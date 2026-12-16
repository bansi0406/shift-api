const express = require('express');
const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const Shift = require('../models/Shift');
const AppError = require('../utils/AppError');
const { auth } = require('../middleware/auth');

const router = express.Router();

// GET /bookings/my  (the logged-in worker's bookings)
router.get('/my', auth, async (req, res, next) => {
  try {
    const bookings = await Booking.find({ worker: req.user._id })
      .populate('shift')
      .sort({ createdAt: -1 });
    res.json({ success: true, count: bookings.length, bookings });
  } catch (err) {
    next(err);
  }
});

// DELETE /bookings/:id
// Transaction-safe cancellation with automatic waitlist promotion.
router.delete('/:id', auth, async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    let promoted = null;

    await session.withTransaction(async () => {
      promoted = null; // reset in case the transaction retries

      const booking = await Booking.findById(req.params.id).session(session);
      if (!booking) throw new AppError('Booking not found', 404);

      const isOwner = booking.worker.equals(req.user._id);
      if (!isOwner && req.user.role !== 'admin') {
        throw new AppError('You can only cancel your own booking', 403);
      }
      if (booking.status === 'cancelled') {
        throw new AppError('Booking is already cancelled', 400);
      }

      const wasConfirmed = booking.status === 'confirmed';

      // 1. Cancel this booking
      booking.status = 'cancelled';
      await booking.save({ session });

      // 2. If it held a seat, give the seat to the oldest waitlisted worker
      if (wasConfirmed) {
        promoted = await Booking.findOneAndUpdate(
          { shift: booking.shift, status: 'waitlisted' },
          { $set: { status: 'confirmed' } },
          { sort: { createdAt: 1 }, returnDocument: 'after', session }
        );

        // 3. Nobody waiting: free up the seat
        if (!promoted) {
          await Shift.updateOne(
            { _id: booking.shift },
            { $inc: { confirmedCount: -1 } },
            { session }
          );
        }
      }
    });

    res.json({
      success: true,
      message: promoted
        ? 'Booking cancelled and the next waitlisted worker was confirmed'
        : 'Booking cancelled',
      promotedBooking: promoted,
    });
  } catch (err) {
    next(err);
  } finally {
    session.endSession();
  }
});

module.exports = router;