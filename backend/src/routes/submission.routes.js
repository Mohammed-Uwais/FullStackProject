const express = require('express');
const router = express.Router();
const {
  executeTestCases,
  submitSolution,
  getMySubmissions,
  getLeaderboard,
  getProblemSolvers
} = require('../controllers/submission.controller');
const { authenticateToken, optionalAuth, requireRole } = require('../middleware/auth.middleware');

// Public / Playground Dry-run execution
router.post('/execute', executeTestCases);

// Public / Department Leaderboard
router.get('/leaderboard', getLeaderboard);

// Staff-only: View students who solved a specific problem
router.get('/problem/:problemId/solvers', authenticateToken, requireRole('staff'), getProblemSolvers);

// Student Submission (Persists to MongoDB if authenticated as student)
router.post('/', optionalAuth, submitSolution);
router.get('/my', authenticateToken, getMySubmissions);

module.exports = router;
