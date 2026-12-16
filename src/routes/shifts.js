const express = require('express');
const mongoose = require('mongoose');
const Shift = require('../models/Shift');
const Booking = require('../models/Booking');
const AppError = require('../utils/AppError');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();

// POST /shifts  (admin only)
router.post('/', auth, requireRole('admin'), async (req, res, next) => {
  try {
    const { client, title, startTime, endTime, capacity } = req.body;
    const shift = await Shift.create({ client, title, startTime, endTime, capacity });
    res.status(201).json({ success: true, shift });
  } catch (err) {
    next(err);
  }
});

// GET /shifts  (any logged-in user)
router.get('/', auth, async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;

    const shifts = await Shift.find(filter).sort({ startTime: 1 });
    res.json({ success: true, count: shifts.length, shifts });
  } catch (err) {
    next(err);
  }
});

// POST /shifts/:id/book  (any logged-in user)
// Runs in a transaction: either the booking AND the count update both happen, or neither.
router.post('/:id/book', auth, async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    let booking;

    await session.withTransaction(async () => {
      const shift = await Shift.findById(req.params.id).session(session);
      if (!shift) throw new AppError('Shift not found', 404);
      if (shift.status !== 'open') throw new AppError('This shift is not open for booking', 400);

      const existing = await Booking.findOne({
        shift: shift._id,
        worker: req.user._id,
        status: { $in: ['confirmed', 'waitlisted'] },
      }).session(session);
      if (existing) throw new AppError('You already have a booking for this shift', 409);

      // Atomic seat grab: only increments if there is still room.
      // If two people book at the same moment, only one can win the last seat.
      const seatTaken = await Shift.findOneAndUpdate(
        { _id: shift._id, $expr: { $lt: ['$confirmedCount', '$capacity'] } },
        { $inc: { confirmedCount: 1 } },
        { returnDocument: 'after', session }
      );

      const [created] = await Booking.create(
        [
          {
            shift: shift._id,
            worker: req.user._id,
            status: seatTaken ? 'confirmed' : 'waitlisted',
            payRateSnapshot: req.user.hourlyRate || 0,
          },
        ],
        { session }
      );
      booking = created;
    });

    res.status(201).json({
      success: true,
      message:
        booking.status === 'confirmed'
          ? 'Booking confirmed'
          : 'Shift is full, you have been added to the waitlist',
      booking,
    });
  } catch (err) {
    next(err);
  } finally {
    session.endSession();
  }
});

module.exports = router;