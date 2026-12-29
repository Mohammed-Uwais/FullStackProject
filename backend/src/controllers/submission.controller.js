const mongoose = require('mongoose');
const { Submission, Problem, Student, DailyProblem } = require('../models');
const { executeCode } = require('../utils/runner');

const VALID_LANGUAGES = ['python', 'c', 'cpp', 'java'];
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const DEPT_ALIASES = {
  'AI&DS': ['AI&DS', 'Artificial Intelligence & Data Science'],
  CSE: ['CSE', 'Computer Science Engineering', 'Computer Science & Engineering'],
  ECE: ['ECE', 'Electronics & Communication Engineering'],
  EEE: ['EEE', 'Electrical & Electronics Engineering'],
  IT: ['IT', 'Information Technology'],
  MECH: ['MECH', 'Mechanical Engineering']
};

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getDateKey(dateObj = new Date()) {
  return dateObj.toISOString().split('T')[0];
}

function getPreviousDateKey(dateKey) {
  const d = new Date(`${dateKey}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return getDateKey(d);
}

/**
 * Resolves problem strictly by ObjectId or exact (case-insensitive) title.
 * Never falls back to an unrelated problem.
 */
async function resolveProblem(problemId) {
  if (!problemId) return null;
  if (mongoose.Types.ObjectId.isValid(problemId)) {
    const p = await Problem.findById(problemId);
    if (p) return p;
  }
  if (typeof problemId === 'string' && problemId.trim()) {
    const escaped = escapeRegex(problemId.trim());
    return await Problem.findOne({ title: { $regex: `^${escaped}$`, $options: 'i' } });
  }
  return null;
}

/**
 * Execute test cases against code (Dry-run mode)
 * POST /api/submissions/execute
 */
const executeTestCases = async (req, res) => {
  try {
    const { problemId, language, code, testCases } = req.body;

    if (!code) {
      return res.status(400).json({
        success: false,
        message: 'Source code is required.'
      });
    }

    const targetLanguage = (language || 'python').toLowerCase();
    if (!VALID_LANGUAGES.includes(targetLanguage)) {
      return res.status(400).json({
        success: false,
        message: `Unsupported language "${language}". Supported: ${VALID_LANGUAGES.join(', ')}.`
      });
    }

    const problem = await resolveProblem(problemId);
    const targetCases = (Array.isArray(testCases) && testCases.length > 0)
      ? testCases
      : (problem ? problem.testCases : []);

    if (!targetCases || targetCases.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No test cases available for execution.'
      });
    }

    // Real code execution
    const result = await executeCode(targetLanguage, code, targetCases);

    return res.status(200).json({
      success: true,
      status: result.status,
      testCasesPassed: result.testCasesPassed,
      totalTestCases: result.totalTestCases,
      executionTime: result.executionTime,
      memoryUsed: result.memoryUsed,
      testCaseResults: result.testCaseResults
    });
  } catch (error) {
    console.error('[Submission - Execute Error]:', error);
    return res.status(500).json({
      success: false,
      message: 'Sandbox execution error: ' + error.message,
      error: error.message
    });
  }
};

/**
 * Submit Solution & Persist Submission into MongoDB Atlas (Updates Streaks & Solved counts)
 * POST /api/submissions
 */
const submitSolution = async (req, res) => {
  try {
    const { problemId, language, code } = req.body;

    if (!code) {
      return res.status(400).json({
        success: false,
        message: 'Source code is required.'
      });
    }

    const targetLanguage = (language || 'python').toLowerCase();
    if (!VALID_LANGUAGES.includes(targetLanguage)) {
      return res.status(400).json({
        success: false,
        message: `Unsupported language "${language}". Supported: ${VALID_LANGUAGES.join(', ')}.`
      });
    }

    const problem = await resolveProblem(problemId);
    if (!problem) {
      return res.status(404).json({
        success: false,
        message: 'Problem not found in database.'
      });
    }

    // Combine public and hidden test cases for final assessment
    const publicCount = problem.testCases.length;
    const allCases = [...problem.testCases, ...(problem.hiddenTestCases || [])];
    if (allCases.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'This problem has no test cases configured for grading.'
      });
    }

    // Real execution evaluation
    const result = await executeCode(targetLanguage, code, allCases);

    // Staff can solve and verify problems (including hidden cases),
    // but Staff IDs MUST NEVER persist submissions or update the student leaderboard.
    const isStaff = Boolean(req.user && req.user.role === 'staff');
    const isStudent = Boolean(req.user && req.user.role === 'student');

    let studentId = !isStaff && isStudent && req.student ? req.student._id : null;
    if (!isStaff && isStudent && !studentId) {
      let student = await Student.findOne({ userId: req.user._id });
      if (!student) {
        student = await Student.create({
          userId: req.user._id,
          rollNumber: 'ROLL-' + req.user._id.toString().substring(18).toUpperCase(),
          department: 'Computer Science Engineering',
          batch: '',
          currentStreak: 0,
          longestStreak: 0,
          totalSolved: 0
        });
      }
      studentId = student._id;
    }

    let savedSubmission = null;
    let updatedProfile = null;
    if (studentId) {
      const submittedAt = new Date();
      const submission = new Submission({
        studentId,
        problemId: problem._id,
        language: targetLanguage,
        code,
        status: result.status,
        testCasesPassed: result.testCasesPassed,
        totalTestCases: result.totalTestCases,
        executionTime: result.executionTime,
        memoryUsed: result.memoryUsed,
        submittedAt
      });

      savedSubmission = await submission.save();

      // If solution is accepted, update Student totalSolved (unique problems) & calendar-day streak
      if (result.status === 'Accepted') {
        const student = await Student.findById(studentId);
        if (student) {
          const alreadySolved = await Submission.exists({
            studentId,
            problemId: problem._id,
            status: 'Accepted',
            _id: { $ne: savedSubmission._id }
          });

          if (!alreadySolved) {
            student.totalSolved += 1;
          }

          const todayKey = getDateKey(submittedAt);
          const yesterdayKey = getPreviousDateKey(todayKey);

          let lastDateKey = student.lastSolvedDate;
          if (!lastDateKey) {
            const lastAccepted = await Submission.findOne({
              studentId,
              status: 'Accepted',
              _id: { $ne: savedSubmission._id }
            }).sort({ submittedAt: -1 }).select('submittedAt');
            if (lastAccepted && lastAccepted.submittedAt) {
              lastDateKey = getDateKey(new Date(lastAccepted.submittedAt));
            }
          }

          if (lastDateKey === todayKey) {
            student.currentStreak = Math.max(1, student.currentStreak);
          } else if (lastDateKey === yesterdayKey) {
            student.currentStreak += 1;
          } else {
            student.currentStreak = 1;
          }

          student.lastSolvedDate = todayKey;
          if (student.currentStreak > student.longestStreak) {
            student.longestStreak = student.currentStreak;
          }

          await student.save();
          updatedProfile = student;
        }
      }
    }

    // Hidden test cases are graded internally for overall verdict,
    // but NEVER returned or displayed in testCaseResults.
    const sanitizedResults = (result.testCaseResults || [])
      .map((tr, idx) => ({ ...tr, isHidden: idx >= publicCount }))
      .filter((tr) => !tr.isHidden);

    const responseMessage = isStaff
      ? 'Evaluated in Faculty Sandbox Mode — Staff ID runs are NOT counted and do NOT update the College Leaderboard.'
      : savedSubmission
        ? 'Submission evaluated and stored in MongoDB.'
        : 'Submission evaluated (sign in as Student to count toward the leaderboard).';

    return res.status(201).json({
      success: true,
      message: responseMessage,
      isStaffSandbox: isStaff,
      isSaved: Boolean(savedSubmission),
      status: result.status,
      testCasesPassed: result.testCasesPassed,
      totalTestCases: result.totalTestCases,
      executionTime: result.executionTime,
      memoryUsed: result.memoryUsed,
      testCaseResults: sanitizedResults,
      submission: savedSubmission,
      updatedProfile
    });
  } catch (error) {
    console.error('[Submission - Submit Error]:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to process submission in database: ' + error.message,
      error: error.message
    });
  }
};

/**
 * Retrieve personal submission history for logged in student
 * GET /api/submissions/my
 */
const getMySubmissions = async (req, res) => {
  try {
    if (!req.student) {
      return res.status(403).json({
        success: false,
        message: 'Only students can view personal submission libraries.'
      });
    }

    const submissions = await Submission.find({ studentId: req.student._id })
      .populate({
        path: 'problemId',
        select: 'title difficulty topic statement inputFormat outputFormat constraints examples testCases allowedLanguages createdBy',
        populate: { path: 'createdBy', select: 'name email role' }
      })
      .sort({ submittedAt: -1 });

    return res.status(200).json({
      success: true,
      count: submissions.length,
      submissions
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch personal submission library.',
      error: error.message
    });
  }
};

/**
 * Get Department & Batch Leaderboard from MongoDB Atlas
 * GET /api/submissions/leaderboard
 */
const getLeaderboard = async (req, res) => {
  try {
    const { department, batch } = req.query;
    const filter = {};

    if (department && department !== 'All') {
      const aliases = DEPT_ALIASES[department] || [department];
      const regexList = aliases.map((name) => new RegExp(`^${escapeRegex(name)}$`, 'i'));
      filter.department = { $in: regexList };
    }
    if (batch && batch !== 'All') {
      filter.batch = batch;
    }

    const totalProblems = await Problem.countDocuments();

    const rawStudents = await Student.find(filter)
      .populate('userId', 'name email role')
      .sort({ totalSolved: -1, currentStreak: -1, longestStreak: -1 })
      .limit(100);

    // Strictly exclude any non-student user (Staff IDs can NEVER appear on leaderboard)
    const students = rawStudents
      .filter((std) => std.userId && std.userId.role === 'student')
      .slice(0, 50);

    // Aggregate real submission accuracy per student
    const studentIds = students.map((s) => s._id);
    const statsAgg = await Submission.aggregate([
      { $match: { studentId: { $in: studentIds } } },
      {
        $group: {
          _id: '$studentId',
          totalSubmissions: { $sum: 1 },
          acceptedSubmissions: {
            $sum: { $cond: [{ $eq: ['$status', 'Accepted'] }, 1, 0] }
          }
        }
      }
    ]);
    const statsMap = new Map();
    for (const row of statsAgg) {
      statsMap.set(row._id.toString(), row);
    }

    const rankings = students.map((std, idx) => {
      const solved = std.totalSolved || 0;
      const stat = statsMap.get(std._id.toString());
      const totalSubs = stat ? stat.totalSubmissions : 0;
      const acceptedSubs = stat ? stat.acceptedSubmissions : 0;
      const accuracyRate = totalSubs > 0
        ? Number(((acceptedSubs / totalSubs) * 100).toFixed(1))
        : 0;
      const completionRate = totalProblems > 0
        ? Math.min(100, Number(((solved / totalProblems) * 100).toFixed(1)))
        : 0;

      return {
        rank: idx + 1,
        name: std.userId ? std.userId.name : 'Engineering Student',
        rollNumber: std.rollNumber,
        department: std.department,
        batch: std.batch,
        currentStreak: std.currentStreak,
        longestStreak: std.longestStreak,
        totalSolved: solved,
        totalProblems,
        totalSubmissions: totalSubs,
        accuracyRate,
        completionRate
      };
    });

    return res.status(200).json({
      success: true,
      count: rankings.length,
      totalProblems,
      leaderboard: rankings
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to generate leaderboard from database.',
      error: error.message
    });
  }
};

/**
 * Get Students who have successfully solved a specific problem (e.g. today's daily problem)
 * GET /api/submissions/problem/:problemId/solvers
 */
const getProblemSolvers = async (req, res) => {
  try {
    const { problemId } = req.params;
    const { date } = req.query;

    if (!problemId || !mongoose.Types.ObjectId.isValid(problemId)) {
      return res.status(400).json({
        success: false,
        message: 'Valid problem ID is required.'
      });
    }

    const problem = await Problem.findById(problemId);
    if (!problem) {
      return res.status(404).json({
        success: false,
        message: 'Problem not found.'
      });
    }

    const submissionFilter = {
      problemId: problem._id,
      status: 'Accepted'
    };

    let statusNote = '';

    // If staff is inspecting solvers for a scheduled daily problem date
    if (date) {
      if (!DATE_REGEX.test(date)) {
        return res.status(400).json({
          success: false,
          message: 'Date query parameter must match YYYY-MM-DD format.'
        });
      }
      const today = getDateKey();
      if (date > today) {
        // Scheduled for a future date (e.g. tomorrow) -> has not started yet!
        return res.status(200).json({
          success: true,
          problemId: problem._id,
          problemTitle: problem.title,
          scheduledDate: date,
          statusNote: `Scheduled for ${date}. This daily challenge has not started yet.`,
          totalSolvedCount: 0,
          solvers: []
        });
      }

      // Check daily problem binding timestamp
      const dailyBinding = await DailyProblem.findOne({ date, problemId: problem._id });
      if (dailyBinding && dailyBinding.createdAt) {
        const windowStart = dailyBinding.createdAt;
        const windowEnd = new Date(windowStart.getTime() + (24 * 60 * 60 * 1000));
        submissionFilter.submittedAt = { $gte: windowStart, $lte: windowEnd };
        statusNote = `Showing verified solvers submitted during the 24-hour daily window for ${date}.`;
      } else {
        const dayStart = new Date(date + 'T00:00:00.000Z');
        const dayEnd = new Date(date + 'T23:59:59.999Z');
        submissionFilter.submittedAt = { $gte: dayStart, $lte: dayEnd };
        statusNote = `Showing verified solvers submitted on ${date}.`;
      }
    }

    // Retrieve all accepted submissions matching filter
    const submissions = await Submission.find(submissionFilter)
      .populate({
        path: 'studentId',
        select: 'rollNumber department batch userId',
        populate: {
          path: 'userId',
          select: 'name email'
        }
      })
      .sort({ submittedAt: -1 });

    // Deduplicate by student, keeping their latest accepted submission
    const studentMap = new Map();
    submissions.forEach((sub) => {
      if (sub.studentId) {
        const studentKey = sub.studentId._id.toString();
        if (!studentMap.has(studentKey)) {
          studentMap.set(studentKey, {
            submissionId: sub._id,
            studentId: sub.studentId._id,
            name: sub.studentId.userId ? sub.studentId.userId.name : 'Student',
            email: sub.studentId.userId ? sub.studentId.userId.email : '',
            rollNumber: sub.studentId.rollNumber,
            department: sub.studentId.department,
            batch: sub.studentId.batch,
            language: sub.language,
            executionTime: sub.executionTime,
            memoryUsed: sub.memoryUsed,
            testCasesPassed: sub.testCasesPassed,
            totalTestCases: sub.totalTestCases,
            submittedAt: sub.submittedAt
          });
        }
      }
    });

    const solvers = Array.from(studentMap.values());

    return res.status(200).json({
      success: true,
      problemId: problem._id,
      problemTitle: problem.title,
      statusNote,
      totalSolvedCount: solvers.length,
      solvers
    });
  } catch (error) {
    console.error('[Submission - Solvers Error]:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve solved students list: ' + error.message,
      error: error.message
    });
  }
};

module.exports = {
  executeTestCases,
  submitSolution,
  getMySubmissions,
  getLeaderboard,
  getProblemSolvers
};
