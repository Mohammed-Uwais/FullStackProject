const express = require('express');
const router = express.Router();
const {
  createProblem,
  getAllProblems,
  getProblemById,
  scheduleDailyProblem,
  getTodayProblem,
  getDailySchedule,
  clearDailyProblem,
  deleteProblem
} = require('../controllers/problem.controller');
const { authenticateToken, optionalAuth, requireRole } = require('../middleware/auth.middleware');

// Public / Authenticated read routes
router.get('/daily/today', optionalAuth, getTodayProblem);
router.get('/daily/schedule', optionalAuth, getDailySchedule);
router.get('/', optionalAuth, getAllProblems);
router.get('/:id', optionalAuth, getProblemById);

// Staff-only Problem Management Routes
router.post('/', authenticateToken, requireRole('staff'), createProblem);
router.post('/schedule', authenticateToken, requireRole('staff'), scheduleDailyProblem);
router.delete('/daily/:date', authenticateToken, requireRole('staff'), clearDailyProblem);
router.delete('/:id', authenticateToken, requireRole('staff'), deleteProblem);

module.exports = router;
