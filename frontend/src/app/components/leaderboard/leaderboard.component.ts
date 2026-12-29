import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ExecutionService } from '../../core/services/execution.service';
import { AuthService } from '../../core/services/auth.service';

export interface LeaderboardEntry {
  rank: number;
  name: string;
  rollNumber: string;
  department: string;
  batch: string;
  currentStreak: number;
  longestStreak: number;
  totalSolved: number;
  totalProblems?: number;
  totalSubmissions?: number;
  accuracyRate: number; // submission accuracy percentage
  completionRate: number; // solved count percentage (totalSolved / totalProblems * 100)
}

@Component({
  selector: 'app-leaderboard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './leaderboard.component.html',
  styleUrls: ['./leaderboard.component.css']
})
export class LeaderboardComponent implements OnInit {
  selectedDepartment: string = 'All';
  selectedBatch: string = 'All';
  totalProblems: number = 0;

  // Logged-in Student Identity Tracking
  currentStudentRoll: string = '';
  currentStudentName: string = '';
  currentUserEmail: string = '';
  currentUserRole: string = '';
  myRankEntry: LeaderboardEntry | null = null;

  departments: string[] = ['All', 'AI&DS', 'CSE', 'ECE', 'EEE', 'IT', 'MECH'];
  batches: string[] = ['All', '2022-2026', '2023-2027', '2024-2028'];

  filteredEntries: LeaderboardEntry[] = [];
  isLoading = false;
  errorMessage = '';

  constructor(
    private executionService: ExecutionService,
    private authService: AuthService
  ) {}

  ngOnInit(): void {
    // Track currently authenticated user role & identity
    this.authService.currentUser$.subscribe((u) => {
      this.currentStudentName = u ? u.name : '';
      this.currentUserEmail = u ? u.email : '';
      this.currentUserRole = u ? u.role : '';
      this.updateMyRank();
    });

    this.authService.currentProfile$.subscribe((p) => {
      if (p && 'rollNumber' in p) {
        this.currentStudentRoll = (p as any).rollNumber || '';
      } else {
        this.currentStudentRoll = '';
      }
      this.updateMyRank();
    });

    this.loadLeaderboard();
  }

  loadLeaderboard(): void {
    this.isLoading = true;
    this.errorMessage = '';
    this.executionService.getLeaderboard(this.selectedDepartment, this.selectedBatch).subscribe({
      next: (res) => {
        this.isLoading = false;
        this.totalProblems = res && typeof res.totalProblems === 'number' ? res.totalProblems : 0;
        if (res && res.success && Array.isArray(res.leaderboard)) {
          this.filteredEntries = res.leaderboard.map((entry: LeaderboardEntry) => ({
            ...entry,
            totalProblems: entry.totalProblems ?? this.totalProblems,
            completionRate:
              typeof entry.completionRate === 'number'
                ? entry.completionRate
                : this.totalProblems > 0
                  ? Math.min(100, Number(((entry.totalSolved / this.totalProblems) * 100).toFixed(1)))
                  : 0
          }));
        } else {
          this.filteredEntries = [];
        }
        this.updateMyRank();
      },
      error: (err) => {
        this.isLoading = false;
        this.filteredEntries = [];
        this.errorMessage = err?.error?.message || 'Could not load leaderboard from backend API.';
        this.updateMyRank();
      }
    });
  }

  getDepartmentShortLabel(dept: string): string {
    const map: Record<string, string> = {
      'Artificial Intelligence & Data Science': 'AI&DS',
      'Computer Science Engineering': 'CSE',
      'Computer Science & Engineering': 'CSE',
      'Electrical & Electronics Engineering': 'EEE',
      'Electronics & Communication Engineering': 'ECE',
      'Information Technology': 'IT',
      'Mechanical Engineering': 'MECH'
    };
    return map[dept] || dept;
  }

  updateMyRank(): void {
    if (this.currentUserRole !== 'student' || !this.filteredEntries || this.filteredEntries.length === 0) {
      this.myRankEntry = null;
      return;
    }

    // Match by student rollNumber or student name
    this.myRankEntry = this.filteredEntries.find((e) => this.isCurrentStudent(e)) || null;
  }

  isCurrentStudent(item: LeaderboardEntry): boolean {
    if (!item || this.currentUserRole !== 'student') return false;
    if (this.currentStudentRoll && item.rollNumber && item.rollNumber.toUpperCase() === this.currentStudentRoll.toUpperCase()) {
      return true;
    }
    if (this.currentStudentName && item.name && item.name.trim().toLowerCase() === this.currentStudentName.trim().toLowerCase()) {
      return true;
    }
    return false;
  }

  onDepartmentChange(dept: string): void {
    this.selectedDepartment = dept;
    this.loadLeaderboard();
  }

  onBatchChange(batch: string): void {
    this.selectedBatch = batch;
    this.loadLeaderboard();
  }
}
