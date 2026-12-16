const mongoose = require('mongoose');

const bookingSchema = new mongoose.Schema(
  {
    // REFERENCES: bookings grow without limit and are queried on their own,
    // so embedding them inside Shift or User would bloat those documents.
    shift: { type: mongoose.Schema.Types.ObjectId, ref: 'Shift', required: true },
    worker: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    status: {
      type: String,
      enum: ['confirmed', 'waitlisted', 'cancelled'],
      default: 'confirmed',
    },
    // EMBEDDED: a small snapshot copied at booking time, so later changes
    // to the worker's hourlyRate do not change past payroll.
    payRateSnapshot: { type: Number, required: true, min: 0 },
  },
  { timestamps: true }
);

// Prevents the same worker holding two active bookings on one shift.
// The partial filter ignores cancelled bookings, so a worker can rebook later.
bookingSchema.index(
  { shift: 1, worker: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['confirmed', 'waitlisted'] } },
  }
);

// Finds the oldest waitlisted booking for a shift quickly (used for promotion)
bookingSchema.index({ shift: 1, status: 1, createdAt: 1 });

module.exports = mongoose.model('Booking', bookingSchema);