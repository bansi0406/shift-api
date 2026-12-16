const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const AppError = require('../utils/AppError');

const router = express.Router();

function signToken(user) {
  return jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET, {
    expiresIn: '1d',
  });
}

// POST /auth/register
router.post('/register', async (req, res, next) => {
  try {
    const { name, email, password, hourlyRate, role, adminKey } = req.body;

    if (!name || !email || !password) {
      throw new AppError('name, email and password are required', 400);
    }
    if (String(password).length < 6) {
      throw new AppError('Password must be at least 6 characters', 400);
    }

    // Only someone with the admin key can create an admin
    const finalRole =
      role === 'admin' && adminKey && adminKey === process.env.ADMIN_KEY
        ? 'admin'
        : 'worker';

    const passwordHash = await bcrypt.hash(String(password), 10);
    const user = await User.create({
      name,
      email,
      passwordHash,
      hourlyRate,
      role: finalRole,
    });

    res.status(201).json({
      success: true,
      token: signToken(user),
      user: { id: user._id, name: user.name, email: user.email, role: user.role },
    });
  } catch (err) {
    next(err);
  }
});

// POST /auth/login
router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      throw new AppError('email and password are required', 400);
    }

    const user = await User.findOne({ email: String(email).toLowerCase() });
    const ok = user && (await bcrypt.compare(String(password), user.passwordHash));
    if (!ok) throw new AppError('Invalid email or password', 401);

    res.json({
      success: true,
      token: signToken(user),
      user: { id: user._id, name: user.name, email: user.email, role: user.role },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;