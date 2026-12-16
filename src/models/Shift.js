const mongoose = require('mongoose');

const shiftSchema = new mongoose.Schema(
  {
    client: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    startTime: { type: Date, required: true },
    endTime: {
      type: Date,
      required: true,
      validate: {
        validator: function (value) {
          return value > this.startTime;
        },
        message: 'endTime must be after startTime',
      },
    },
    capacity: { type: Number, required: true, min: 1 },
    confirmedCount: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ['open', 'closed', 'cancelled'],
      default: 'open',
    },
  },
  { timestamps: true }
);

// Compound index: list upcoming open shifts quickly
shiftSchema.index({ status: 1, startTime: 1 });

module.exports = mongoose.model('Shift', shiftSchema);