# Shift Booking API

Backend for a staffing and payroll agency. Workers book shifts, and when a shift is full they join a waitlist. When a confirmed worker cancels, the oldest waitlisted worker is promoted automatically.

**Stack:** Node.js, Express, MongoDB, Mongoose, JWT, Jest, Supertest.

## Setup

1. `npm install`
2. Copy `.env.example` to `.env` and fill in the values.
   - Use a MongoDB deployment that runs as a replica set (MongoDB Atlas does), because transactions need one.
3. `npm start` runs the server on port 3000.
4. `npm test` runs the test suite. It uses a separate database called `shiftdb_test` on the same cluster and drops it when finished.

## Data model

| Collection | Main fields |
|---|---|
| User | name, email (unique), passwordHash, role (`worker` / `admin`), hourlyRate |
| Shift | client, title, startTime, endTime, capacity, confirmedCount, status |
| Booking | shift (ref), worker (ref), status (`confirmed` / `waitlisted` / `cancelled`), payRateSnapshot |

### References vs embedding

- **Referenced:** `Booking.shift` and `Booking.worker`. Bookings grow without limit and are queried on their own (per worker, per shift, in reports), so embedding them inside Shift or User would create ever-growing documents.
- **Embedded:** `Booking.payRateSnapshot`, a single number copied at booking time. Later changes to a worker's hourly rate must not change past payroll, and the value is always read together with the booking.

### Indexes

| Index | Why |
|---|---|
| Booking `{ shift: 1, worker: 1 }` unique, partial (confirmed and waitlisted only) | Stops a worker from holding two active bookings on one shift, while still allowing rebooking after a cancellation |
| Booking `{ shift: 1, status: 1, createdAt: 1 }` | Finds the oldest waitlisted booking for a shift quickly |
| Shift `{ status: 1, startTime: 1 }` | Lists upcoming open shifts quickly |
| User `email` unique | Prevents duplicate accounts |

## Transactions

- **Booking** runs in a transaction. The seat is taken with one atomic update (`confirmedCount < capacity`), so two workers booking the last seat at the same moment cannot both win. If there is no seat, the booking is created as `waitlisted`.
- **Cancellation** runs in `session.withTransaction()`. It marks the booking `cancelled`. If the booking was confirmed, it promotes the oldest waitlisted booking, and the seat count stays the same. If nobody is waiting, it decrements `confirmedCount`. Both changes happen together or not at all.

## Error handling

Every error goes through one central handler and returns the same shape:

```json
{ "success": false, "message": "Validation failed", "details": ["..."] }
```

Errors are thrown as `AppError(message, statusCode)`. Mongoose validation errors, duplicate keys, bad ids and JWT errors are mapped to proper status codes.

## Endpoints

| Method | Path | Access | Description |
|---|---|---|---|
| POST | /auth/register | public | Create an account (admin needs `adminKey`) |
| POST | /auth/login | public | Returns a JWT |
| POST | /shifts | admin | Create a shift |
| GET | /shifts | logged in | List shifts |
| POST | /shifts/:id/book | logged in | Book a shift or join the waitlist |
| GET | /bookings/my | logged in | The caller's bookings |
| DELETE | /bookings/:id | owner or admin | Cancel, with automatic waitlist promotion |
| GET | /reports/fill-rate | admin | Confirmed, waitlisted and fill rate per shift |
| GET | /reports/worker-pay | admin | Hours and pay per worker |
| GET | /reports/cancellations-per-week | admin | Cancellations per ISO week |

All reports use MongoDB aggregation pipelines (`$match`, `$group`, `$lookup`, `$project`). Nothing is filtered or calculated in Node.

## Tests

`npm test` runs 17 tests with Jest and Supertest: auth success and failure, role checks, booking up to capacity, waitlisting, duplicate booking, promotion of the oldest waitlisted worker, seat release, the error format, and all three reports.

A Postman collection is in `postman/shift-api.postman_collection.json`.