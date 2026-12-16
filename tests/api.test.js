require('dotenv').config();
process.env.JWT_SECRET = 'test-secret';
process.env.ADMIN_KEY = 'test-admin-key';

const request = require('supertest');
const mongoose = require('mongoose');

const app = require('../src/app');
const User = require('../src/models/User');
const Shift = require('../src/models/Shift');
const Booking = require('../src/models/Booking');

let counter = 0;

// ---------- helpers ----------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function registerUser(overrides = {}) {
  counter += 1;
  const body = {
    name: `User ${counter}`,
    email: `user${counter}@test.com`,
    password: '123456',
    hourlyRate: 20,
    ...overrides,
  };
  const res = await request(app).post('/auth/register').send(body);
  return { token: res.body.token, id: res.body.user.id };
}

function createAdmin() {
  return registerUser({
    role: 'admin',
    adminKey: process.env.ADMIN_KEY,
    hourlyRate: 0,
  });
}

async function createShift(adminToken, capacity = 1) {
  const res = await request(app)
    .post('/shifts')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      client: 'Acme',
      title: 'Warehouse help',
      startTime: '2027-01-10T09:00:00Z',
      endTime: '2027-01-10T17:00:00Z', // 8 hours
      capacity,
    });
  return res.body.shift;
}

const book = (token, shiftId) =>
  request(app).post(`/shifts/${shiftId}/book`).set('Authorization', `Bearer ${token}`);

const cancel = (token, bookingId) =>
  request(app).delete(`/bookings/${bookingId}`).set('Authorization', `Bearer ${token}`);

const myBookings = (token) =>
  request(app).get('/bookings/my').set('Authorization', `Bearer ${token}`);

// ---------- setup / teardown ----------

beforeAll(async () => {
  if (!process.env.MONGO_URI) {
    throw new Error('MONGO_URI is missing in your .env file');
  }
  // A separate database, so your real data in "shiftdb" is never touched.
  // Atlas runs as a replica set, so transactions work.
  await mongoose.connect(process.env.MONGO_URI, { dbName: 'shiftdb_test' });
  await Promise.all([User.init(), Shift.init(), Booking.init()]);
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Shift.deleteMany({}),
    Booking.deleteMany({}),
  ]);
});

// ---------- tests ----------

describe('Auth', () => {
  test('register returns a token', async () => {
    const res = await request(app)
      .post('/auth/register')
      .send({ name: 'Test Worker', email: 'a@test.com', password: '123456' });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.token).toBeDefined();
    expect(res.body.user.role).toBe('worker');
  });

  test('register rejects a duplicate email', async () => {
    const body = { name: 'Test Worker', email: 'dup@test.com', password: '123456' };
    await request(app).post('/auth/register').send(body);
    const res = await request(app).post('/auth/register').send(body);

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
  });

  test('login works with the right password', async () => {
    await request(app)
      .post('/auth/register')
      .send({ name: 'Test Worker', email: 'login@test.com', password: '123456' });

    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'login@test.com', password: '123456' });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
  });

  test('login fails with the wrong password', async () => {
    await request(app)
      .post('/auth/register')
      .send({ name: 'Test Worker', email: 'wrong@test.com', password: '123456' });

    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'wrong@test.com', password: 'badpassword' });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  test('protected route without a token returns 401', async () => {
    const res = await request(app).get('/shifts');
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  test('a worker cannot create shifts (403)', async () => {
    const worker = await registerUser();
    const res = await request(app)
      .post('/shifts')
      .set('Authorization', `Bearer ${worker.token}`)
      .send({
        client: 'Acme',
        title: 'X',
        startTime: '2027-01-10T09:00:00Z',
        endTime: '2027-01-10T17:00:00Z',
        capacity: 1,
      });

    expect(res.status).toBe(403);
  });
});

describe('Booking and waitlist', () => {
  test('books up to capacity, then waitlists', async () => {
    const admin = await createAdmin();
    const shift = await createShift(admin.token, 2);
    const w1 = await registerUser();
    const w2 = await registerUser();
    const w3 = await registerUser();

    const r1 = await book(w1.token, shift._id);
    const r2 = await book(w2.token, shift._id);
    const r3 = await book(w3.token, shift._id);

    expect(r1.body.booking.status).toBe('confirmed');
    expect(r2.body.booking.status).toBe('confirmed');
    expect(r3.body.booking.status).toBe('waitlisted');

    const updated = await Shift.findById(shift._id);
    expect(updated.confirmedCount).toBe(2);
  });

  test('rejects a duplicate booking', async () => {
    const admin = await createAdmin();
    const shift = await createShift(admin.token, 2);
    const w1 = await registerUser();

    await book(w1.token, shift._id);
    const again = await book(w1.token, shift._id);

    expect(again.status).toBe(409);
    expect(again.body.success).toBe(false);
  });

  test('cancelling promotes the OLDEST waitlisted worker', async () => {
    const admin = await createAdmin();
    const shift = await createShift(admin.token, 1);
    const w1 = await registerUser();
    const w2 = await registerUser();
    const w3 = await registerUser();

    const b1 = await book(w1.token, shift._id);
    await sleep(10);
    await book(w2.token, shift._id); // waitlisted first
    await sleep(10);
    await book(w3.token, shift._id); // waitlisted second

    const res = await cancel(w1.token, b1.body.booking._id);
    expect(res.status).toBe(200);
    expect(res.body.promotedBooking).not.toBeNull();

    const w2List = await myBookings(w2.token);
    const w3List = await myBookings(w3.token);
    expect(w2List.body.bookings[0].status).toBe('confirmed');
    expect(w3List.body.bookings[0].status).toBe('waitlisted');

    // The seat moved to worker 2, so the count must stay at 1
    const updated = await Shift.findById(shift._id);
    expect(updated.confirmedCount).toBe(1);
  });

  test('cancelling with nobody waiting frees the seat', async () => {
    const admin = await createAdmin();
    const shift = await createShift(admin.token, 2);
    const w1 = await registerUser();

    const b1 = await book(w1.token, shift._id);
    await cancel(w1.token, b1.body.booking._id);

    const updated = await Shift.findById(shift._id);
    expect(updated.confirmedCount).toBe(0);
  });

  test("a worker cannot cancel someone else's booking", async () => {
    const admin = await createAdmin();
    const shift = await createShift(admin.token, 2);
    const w1 = await registerUser();
    const w2 = await registerUser();

    const b1 = await book(w1.token, shift._id);
    const res = await cancel(w2.token, b1.body.booking._id);

    expect(res.status).toBe(403);
  });
});

describe('Error format', () => {
  test('unknown route returns the standard error shape', async () => {
    const res = await request(app).get('/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      message: expect.any(String),
    });
  });

  test('validation errors return the standard error shape', async () => {
    const admin = await createAdmin();
    const res = await request(app)
      .post('/shifts')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ client: 'Acme' }); // missing fields

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toBe('Validation failed');
    expect(Array.isArray(res.body.details)).toBe(true);
  });
});

describe('Reports', () => {
  test('fill-rate report', async () => {
    const admin = await createAdmin();
    const shift = await createShift(admin.token, 2);
    const w1 = await registerUser();
    await book(w1.token, shift._id);

    const res = await request(app)
      .get('/reports/fill-rate')
      .set('Authorization', `Bearer ${admin.token}`);

    expect(res.status).toBe(200);
    expect(res.body.report).toHaveLength(1);
    expect(res.body.report[0].confirmed).toBe(1);
    expect(res.body.report[0].fillRatePercent).toBe(50);
  });

  test('worker-pay report uses hours x pay rate', async () => {
    const admin = await createAdmin();
    const shift = await createShift(admin.token, 1);
    const w1 = await registerUser({ hourlyRate: 20 });
    await book(w1.token, shift._id);

    const res = await request(app)
      .get('/reports/worker-pay')
      .set('Authorization', `Bearer ${admin.token}`);

    expect(res.status).toBe(200);
    expect(res.body.report).toHaveLength(1);
    expect(res.body.report[0].totalHours).toBe(8);
    expect(res.body.report[0].totalPay).toBe(160);
  });

  test('cancellations-per-week report', async () => {
    const admin = await createAdmin();
    const shift = await createShift(admin.token, 1);
    const w1 = await registerUser();
    const b1 = await book(w1.token, shift._id);
    await cancel(w1.token, b1.body.booking._id);

    const res = await request(app)
      .get('/reports/cancellations-per-week')
      .set('Authorization', `Bearer ${admin.token}`);

    expect(res.status).toBe(200);
    expect(res.body.report[0].cancellations).toBe(1);
  });

  test('a worker cannot view reports', async () => {
    const worker = await registerUser();
    const res = await request(app)
      .get('/reports/fill-rate')
      .set('Authorization', `Bearer ${worker.token}`);

    expect(res.status).toBe(403);
  });
});