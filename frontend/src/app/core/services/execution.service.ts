import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import {
  ExecutionResult,
  SupportedLanguage,
  TestCase
} from '../models/problem.model';
import { API_BASE_URL } from '../config/api.config';

@Injectable({
  providedIn: 'root'
})
export class ExecutionService {
  private readonly apiUrl = `${API_BASE_URL}/submissions`;

  constructor(private http: HttpClient) {}

  /**
   * Execute code against public test cases (Dry-run mode)
   */
  runPublicTestCases(
    problemId: string,
    language: SupportedLanguage,
    code: string,
    publicTestCases: TestCase[]
  ): Observable<ExecutionResult> {
    const payload = {
      problemId,
      language,
      code,
      testCases: publicTestCases,
      isDryRun: true
    };

    return this.http.post<ExecutionResult>(`${this.apiUrl}/execute`, payload);
  }

  /**
   * Submit code against complete test suite (including hidden test cases)
   */
  submitSolution(
    problemId: string,
    language: SupportedLanguage,
    code: string,
    _allTestCases?: TestCase[]
  ): Observable<ExecutionResult> {
    const payload = {
      problemId,
      language,
      code,
      isDryRun: false
    };

    return this.http.post<ExecutionResult>(`${this.apiUrl}`, payload);
  }

  /**
   * Fetch authenticated student's submission history
   */
  getMySubmissions(): Observable<{ success: boolean; count: number; submissions: any[] }> {
    return this.http.get<{ success: boolean; count: number; submissions: any[] }>(`${this.apiUrl}/my`);
  }

  /**
   * Fetch leaderboard from backend (sorted by totalSolved descending)
   */
  getLeaderboard(department?: string, batch?: string): Observable<any> {
    const params: any = {};
    if (department && department !== 'All') params.department = department;
    if (batch && batch !== 'All') params.batch = batch;

    return this.http.get<any>(`${this.apiUrl}/leaderboard?_t=${Date.now()}`, { params });
  }

  /**
   * Fetch list of students who solved a specific problem (Staff only)
   */
  getProblemSolvers(problemId: string, date?: string): Observable<{
    success: boolean;
    problemId: string;
    problemTitle: string;
    scheduledDate?: string;
    statusNote?: string;
    totalSolvedCount: number;
    solvers: any[];
  }> {
    let url = `${this.apiUrl}/problem/${problemId}/solvers?_t=${Date.now()}`;
    if (date) {
      url += `&date=${encodeURIComponent(date)}`;
    }
    return this.http.get<any>(url).pipe(
      catchError(() => of({ success: false, problemId, problemTitle: '', totalSolvedCount: 0, solvers: [] }))
    );
  }
}
