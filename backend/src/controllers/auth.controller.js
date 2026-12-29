const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { User, Student, Staff } = require('../models');
const { getJwtSecret } = require('../middleware/auth.middleware');
const { isSmtpConfigured, sendPasswordResetOtpEmail } = require('../utils/mailer');

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds
const OTP_MAX_ATTEMPTS = 5;

function hashOtp(otp) {
  return crypto.createHmac('sha256', getJwtSecret()).update(String(otp)).digest('hex');
}

function timingSafeHexEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

/**
 * Generate standard signed JWT token for student or staff
 */
const generateToken = (userId, role, profileId) => {
  return jwt.sign(
    {
      id: userId,
      role: role,
      profileId: profileId
    },
    getJwtSecret(),
    {
      expiresIn: process.env.JWT_EXPIRES_IN || '7d'
    }
  );
};

/**
 * Register a new Student account
 * POST /api/auth/register/student
 */
const registerStudent = async (req, res) => {
  try {
    const { name, email, password, rollNumber, department, batch } = req.body;

    // Field presence validation
    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Name, email, and password are required.'
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long.'
      });
    }

    // Check email uniqueness
    const existingUser = await User.findOne({ email: email.toLowerCase().trim() });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email address already exists. Please log in.'
      });
    }

    // Resolve or generate unique roll number
    const finalRoll = (rollNumber && rollNumber.trim()) 
      ? rollNumber.toUpperCase().trim() 
      : ('ROLL-' + Date.now().toString(36).toUpperCase());

    const existingRoll = await Student.findOne({ rollNumber: finalRoll });
    if (existingRoll) {
      return res.status(409).json({
        success: false,
        message: 'A student profile with this roll number is already registered.'
      });
    }

    // 1. Create Base User with role 'student'
    let savedUser = null;
    try {
      const newUser = new User({
        name: name.trim(),
        email: email.toLowerCase().trim(),
        password: password,
        role: 'student'
      });
      savedUser = await newUser.save();

      // 2. Create Student Profile (use resolved finalRoll and safe defaults)
      const newStudent = new Student({
        userId: savedUser._id,
        rollNumber: finalRoll,
        department: (department && department.trim()) ? department.trim() : 'Computer Science Engineering',
        batch: (batch && batch.trim()) ? batch.trim() : '',
        currentStreak: 0,
        longestStreak: 0,
        totalSolved: 0
      });
      const savedStudent = await newStudent.save();

      // 3. Issue JWT Token
      const token = generateToken(savedUser._id, 'student', savedStudent._id);

      return res.status(201).json({
        success: true,
        message: 'Student registration completed successfully.',
        token,
        user: {
          _id: savedUser._id,
          name: savedUser.name,
          email: savedUser.email,
          role: savedUser.role,
          createdAt: savedUser.createdAt
        },
        profile: savedStudent
      });
    } catch (innerError) {
      // Clean up orphan User record if Student profile creation failed
      if (savedUser && savedUser._id) {
        await User.findByIdAndDelete(savedUser._id).catch(() => {});
      }
      throw innerError;
    }
  } catch (error) {
    console.error('[Auth Error - Register Student]:', error);
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email or roll number already exists.'
      });
    }
    if (error.name === 'ValidationError') {
      const firstMsg = Object.values(error.errors).map((e) => e.message)[0];
      return res.status(400).json({
        success: false,
        message: firstMsg || 'Invalid registration details.'
      });
    }
    return res.status(500).json({
      success: false,
      message: 'Internal server error while creating student account.',
      error: error.message
    });
  }
};

/**
 * Register a new Staff account
 * POST /api/auth/register/staff
 */
const registerStaff = async (req, res) => {
  try {
    const { name, email, password, employeeId, department, designation } = req.body;

    // Field presence validation
    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Name, email, and password are required.'
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long.'
      });
    }

    // Check email uniqueness
    const existingUser = await User.findOne({ email: email.toLowerCase().trim() });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email address already exists. Please log in.'
      });
    }

    // Check or generate employeeId
    const finalEmp = (employeeId && employeeId.trim())
      ? employeeId.toUpperCase().trim()
      : ('EMP-' + Date.now().toString(36).toUpperCase());

    const existingEmployee = await Staff.findOne({ employeeId: finalEmp });
    if (existingEmployee) {
      return res.status(409).json({
        success: false,
        message: 'A staff profile with this employee ID is already registered.'
      });
    }

    // 1. Create Base User with role 'staff'
    let savedUser = null;
    try {
      const newUser = new User({
        name: name.trim(),
        email: email.toLowerCase().trim(),
        password: password,
        role: 'staff'
      });
      savedUser = await newUser.save();

      // 2. Create Staff Profile (use resolved finalEmp and safe defaults)
      const newStaff = new Staff({
        userId: savedUser._id,
        employeeId: finalEmp,
        department: (department && department.trim()) ? department.trim() : 'Computer Science Engineering',
        designation: (designation && designation.trim()) ? designation.trim() : 'Assistant Professor'
      });
      const savedStaff = await newStaff.save();

      // 3. Issue JWT Token
      const token = generateToken(savedUser._id, 'staff', savedStaff._id);

      return res.status(201).json({
        success: true,
        message: 'Staff registration completed successfully.',
        token,
        user: {
          _id: savedUser._id,
          name: savedUser.name,
          email: savedUser.email,
          role: savedUser.role,
          createdAt: savedUser.createdAt
        },
        profile: savedStaff
      });
    } catch (innerError) {
      // Clean up orphan User record if Staff profile creation failed
      if (savedUser && savedUser._id) {
        await User.findByIdAndDelete(savedUser._id).catch(() => {});
      }
      throw innerError;
    }
  } catch (error) {
    console.error('[Auth Error - Register Staff]:', error);
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email or employee ID already exists.'
      });
    }
    if (error.name === 'ValidationError') {
      const firstMsg = Object.values(error.errors).map((e) => e.message)[0];
      return res.status(400).json({
        success: false,
        message: firstMsg || 'Invalid registration details.'
      });
    }
    return res.status(500).json({
      success: false,
      message: 'Internal server error while creating staff account.',
      error: error.message
    });
  }
};

/**
 * Universal Login for Student and Staff
 * POST /api/auth/login
 */
const login = async (req, res) => {
  try {
    const { email, password, role } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required.'
      });
    }

    // Retrieve user including password hash
    const user = await User.findOne({ email: email.toLowerCase().trim() }).select('+password');
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials. User not found.'
      });
    }

    // Validate password
    const isPasswordValid = await user.comparePassword(password);
    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials. Password incorrect.'
      });
    }

    // Enforce Faculty vs Student portal separation when role is specified by login portal
    if (role && (role === 'student' || role === 'staff') && user.role !== role) {
      const targetPortal = user.role === 'staff' ? 'Staff / Faculty Portal' : 'Student Portal';
      const userLabel = user.role === 'staff' ? 'Faculty Staff' : 'Student';
      return res.status(403).json({
        success: false,
        message: `This account is registered as ${userLabel}. Please switch to the ${targetPortal} to sign in.`
      });
    }

    // Fetch corresponding profile
    let profile = null;
    if (user.role === 'student') {
      profile = await Student.findOne({ userId: user._id });
    } else if (user.role === 'staff') {
      profile = await Staff.findOne({ userId: user._id });
    }

    // Issue JWT Token
    const token = generateToken(user._id, user.role, profile ? profile._id : null);

    return res.status(200).json({
      success: true,
      message: 'Login successful.',
      token,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt
      },
      profile
    });
  } catch (error) {
    console.error('[Auth Error - Login]:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error during authentication.',
      error: error.message
    });
  }
};

/**
 * Get authenticated user profile and permissions
 * GET /api/auth/me
 */
const getMe = async (req, res) => {
  try {
    return res.status(200).json({
      success: true,
      user: {
        _id: req.user._id,
        name: req.user.name,
        email: req.user.email,
        role: req.user.role,
        createdAt: req.user.createdAt
      },
      profile: req.profile
    });
  } catch (error) {
    console.error('[Auth Error - GetMe]:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve profile data.',
      error: error.message
    });
  }
};

/**
 * Request a 6-digit password reset OTP
 * POST /api/auth/forgot-password
 */
const forgotPassword = async (req, res) => {
  try {
    const { email, role } = req.body;

    if (!email || !String(email).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Registered email address is required.'
      });
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const isProduction = process.env.NODE_ENV === 'production';

    // Ensure real email delivery is configured before generating OTPs
    if (!isSmtpConfigured()) {
      return res.status(503).json({
        success: false,
        message: 'Email delivery is not configured yet. Add SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM to backend/.env and restart the server.'
      });
    }

    const user = await User.findOne({ email: normalizedEmail }).select(
      '+resetPasswordOtpHash +resetPasswordExpiresAt +resetPasswordAttempts +resetPasswordLastRequestedAt'
    );

    // Avoid user enumeration in production
    if (!user) {
      if (isProduction) {
        return res.status(200).json({
          success: true,
          message: 'If an account matches this email, a 6-digit reset code has been sent.'
        });
      }
      return res.status(404).json({
        success: false,
        message: 'No account found with this email address.'
      });
    }

    // Match login portal separation when role is passed
    if (role && (role === 'student' || role === 'staff') && user.role !== role) {
      const targetPortal = user.role === 'staff' ? 'Staff / Faculty Portal' : 'Student Portal';
      const userLabel = user.role === 'staff' ? 'Faculty Staff' : 'Student';
      return res.status(403).json({
        success: false,
        message: `This account is registered as ${userLabel}. Please switch to the ${targetPortal} to reset your password.`
      });
    }

    // Enforce resend cooldown
    if (
      user.resetPasswordLastRequestedAt &&
      Date.now() - user.resetPasswordLastRequestedAt.getTime() < OTP_COOLDOWN_MS
    ) {
      const waitSeconds = Math.ceil(
        (OTP_COOLDOWN_MS - (Date.now() - user.resetPasswordLastRequestedAt.getTime())) / 1000
      );
      return res.status(429).json({
        success: false,
        message: `Please wait ${waitSeconds}s before requesting another reset code.`
      });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    user.resetPasswordOtpHash = hashOtp(otp);
    user.resetPasswordExpiresAt = new Date(Date.now() + OTP_TTL_MS);
    user.resetPasswordAttempts = 0;
    user.resetPasswordLastRequestedAt = new Date();
    await user.save();

    try {
      await sendPasswordResetOtpEmail({
        to: normalizedEmail,
        name: user.name,
        otp,
        expiresInMinutes: 10
      });
    } catch (mailError) {
      console.error('[Auth Error - Send Reset Email]:', mailError.message);
      // Clear OTP state so the user can retry cleanly once SMTP is fixed
      user.resetPasswordOtpHash = null;
      user.resetPasswordExpiresAt = null;
      user.resetPasswordAttempts = 0;
      user.resetPasswordLastRequestedAt = null;
      await user.save();
      return res.status(502).json({
        success: false,
        message: 'Failed to send reset email. Please verify SMTP credentials in backend/.env.'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'A 6-digit verification code has been sent to your email address. Please check your inbox (and spam folder).',
      expiresInMinutes: 10
    });
  } catch (error) {
    console.error('[Auth Error - Forgot Password]:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to process password reset request.',
      error: error.message
    });
  }
};

/**
 * Verify 6-digit OTP and set a new password
 * POST /api/auth/reset-password
 */
const resetPassword = async (req, res) => {
  try {
    const { email, otp, newPassword } = req.body;

    if (!email || !otp || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Email, 6-digit reset code, and new password are required.'
      });
    }

    const cleanOtp = String(otp).trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      return res.status(400).json({
        success: false,
        message: 'Reset code must be exactly 6 digits.'
      });
    }

    if (String(newPassword).length < 6) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 6 characters long.'
      });
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail }).select(
      '+password +resetPasswordOtpHash +resetPasswordExpiresAt +resetPasswordAttempts +resetPasswordLastRequestedAt'
    );

    if (!user || !user.resetPasswordOtpHash || !user.resetPasswordExpiresAt) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired reset code. Please request a new one.'
      });
    }

    if (Date.now() > user.resetPasswordExpiresAt.getTime()) {
      user.resetPasswordOtpHash = null;
      user.resetPasswordExpiresAt = null;
      user.resetPasswordAttempts = 0;
      await user.save();
      return res.status(400).json({
        success: false,
        message: 'Reset code has expired. Please request a new code.'
      });
    }

    if ((user.resetPasswordAttempts || 0) >= OTP_MAX_ATTEMPTS) {
      user.resetPasswordOtpHash = null;
      user.resetPasswordExpiresAt = null;
      user.resetPasswordAttempts = 0;
      await user.save();
      return res.status(429).json({
        success: false,
        message: 'Too many invalid attempts. Please request a new reset code.'
      });
    }

    const candidateHash = hashOtp(cleanOtp);
    if (!timingSafeHexEqual(candidateHash, user.resetPasswordOtpHash)) {
      user.resetPasswordAttempts = (user.resetPasswordAttempts || 0) + 1;
      const remaining = OTP_MAX_ATTEMPTS - user.resetPasswordAttempts;
      if (remaining <= 0) {
        user.resetPasswordOtpHash = null;
        user.resetPasswordExpiresAt = null;
        user.resetPasswordAttempts = 0;
      }
      await user.save();
      return res.status(400).json({
        success: false,
        message:
          remaining > 0
            ? `Invalid reset code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
            : 'Too many invalid attempts. Please request a new reset code.'
      });
    }

    // Update password (pre-save hook hashes with bcrypt cost 12) and clear OTP state
    user.password = String(newPassword);
    user.resetPasswordOtpHash = null;
    user.resetPasswordExpiresAt = null;
    user.resetPasswordAttempts = 0;
    user.resetPasswordLastRequestedAt = null;
    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Password reset successfully. You can now sign in with your new password.'
    });
  } catch (error) {
    console.error('[Auth Error - Reset Password]:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to reset password.',
      error: error.message
    });
  }
};

module.exports = {
  registerStudent,
  registerStaff,
  login,
  getMe,
  forgotPassword,
  resetPassword
};
