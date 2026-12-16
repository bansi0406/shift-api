const express = require('express');
const Shift = require('../models/Shift');
const Booking = require('../models/Booking');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();

// All reports are admin only and use aggregation pipelines only
// (no filtering or maths in JavaScript).
router.use(auth, requireRole('admin'));

// GET /reports/fill-rate
// For every shift: confirmed count, waitlisted count and fill rate in percent.
router.get('/fill-rate', async (req, res, next) => {
  try {
    const report = await Shift.aggregate([
      {
        $lookup: {
          from: 'bookings',
          localField: '_id',
          foreignField: 'shift',
          as: 'bookings',
        },
      },
      {
        $project: {
          _id: 0,
          shiftId: '$_id',
          client: 1,
          title: 1,
          startTime: 1,
          capacity: 1,
          confirmed: {
            $size: {
              $filter: {
                input: '$bookings',
                as: 'b',
                cond: { $eq: ['$$b.status', 'confirmed'] },
              },
            },
          },
          waitlisted: {
            $size: {
              $filter: {
                input: '$bookings',
                as: 'b',
                cond: { $eq: ['$$b.status', 'waitlisted'] },
              },
            },
          },
        },
      },
      {
        $addFields: {
          fillRatePercent: {
            $round: [
              { $multiply: [{ $divide: ['$confirmed', '$capacity'] }, 100] },
              1,
            ],
          },
        },
      },
      { $sort: { startTime: 1 } },
    ]);

    res.json({ success: true, count: report.length, report });
  } catch (err) {
    next(err);
  }
});

// GET /reports/worker-pay
// For every worker: total hours and total pay from confirmed bookings.
// Uses the pay rate saved on the booking (payRateSnapshot), not the current rate.
router.get('/worker-pay', async (req, res, next) => {
  try {
    const report = await Booking.aggregate([
      { $match: { status: 'confirmed' } },
      {
        $lookup: {
          from: 'shifts',
          localField: 'shift',
          foreignField: '_id',
          as: 'shiftDoc',
        },
      },
      { $unwind: '$shiftDoc' },
      {
        $addFields: {
          hours: {
            $divide: [
              { $subtract: ['$shiftDoc.endTime', '$shiftDoc.startTime'] },
              1000 * 60 * 60,
            ],
          },
        },
      },
      { $addFields: { amount: { $multiply: ['$hours', '$payRateSnapshot'] } } },
      {
        $group: {
          _id: '$worker',
          shiftCount: { $sum: 1 },
          totalHours: { $sum: '$hours' },
          totalPay: { $sum: '$amount' },
        },
      },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'user',
        },
      },
      { $unwind: '$user' },
      {
        $project: {
          _id: 0,
          workerId: '$_id',
          name: '$user.name',
          email: '$user.email',
          shiftCount: 1,
          totalHours: { $round: ['$totalHours', 2] },
          totalPay: { $round: ['$totalPay', 2] },
        },
      },
      { $sort: { totalPay: -1 } },
    ]);

    res.json({ success: true, count: report.length, report });
  } catch (err) {
    next(err);
  }
});

// GET /reports/cancellations-per-week
// Number of cancelled bookings in each ISO week.
router.get('/cancellations-per-week', async (req, res, next) => {
  try {
    const report = await Booking.aggregate([
      { $match: { status: 'cancelled' } },
      {
        $group: {
          _id: {
            year: { $isoWeekYear: '$updatedAt' },
            week: { $isoWeek: '$updatedAt' },
          },
          cancellations: { $sum: 1 },
        },
      },
      {
        $project: {
          _id: 0,
          year: '$_id.year',
          week: '$_id.week',
          cancellations: 1,
        },
      },
      { $sort: { year: 1, week: 1 } },
    ]);

    res.json({ success: true, count: report.length, report });
  } catch (err) {
    next(err);
  }
});

module.exports = router;