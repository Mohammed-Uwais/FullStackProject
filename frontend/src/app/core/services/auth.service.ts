import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { BehaviorSubject, Observable, of } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';
import { AuthResponse, User, UserRole, StudentProfile, StaffProfile } from '../models/auth.model';
import { API_BASE_URL } from '../config/api.config';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private readonly apiUrl = `${API_BASE_URL}/auth`;
  private readonly TOKEN_KEY = 'cd_auth_token';
  private readonly USER_KEY = 'cd_user';
  private readonly PROFILE_KEY = 'cd_profile';

  private currentToken: string | null = null;

  private currentUserSubject = new BehaviorSubject<User | null>(null);
  public currentUser$ = this.currentUserSubject.asObservable();

  private currentProfileSubject = new BehaviorSubject<StudentProfile | StaffProfile | null>(null);
  public currentProfile$ = this.currentProfileSubject.asObservable();

  constructor(private http: HttpClient) {
    this.loadStoredUser();
  }

  private loadStoredUser(): void {
    // Use per-tab sessionStorage so Faculty and Student tabs never overwrite each other's token
    const storedToken = sessionStorage.getItem(this.TOKEN_KEY);
    const storedUser = sessionStorage.getItem(this.USER_KEY);
    const storedProfile = sessionStorage.getItem(this.PROFILE_KEY);

    if (storedToken) {
      this.currentToken = storedToken;
    }
    if (storedUser) {
      try {
        this.currentUserSubject.next(JSON.parse(storedUser));
      } catch (e) {
        sessionStorage.removeItem(this.USER_KEY);
      }
    }
    if (storedProfile) {
      try {
        this.currentProfileSubject.next(JSON.parse(storedProfile));
      } catch (e) {
        sessionStorage.removeItem(this.PROFILE_KEY);
      }
    }

    // Clear any legacy shared localStorage auth entries to avoid cross-tab role mismatches
    localStorage.removeItem(this.TOKEN_KEY);
    localStorage.removeItem(this.USER_KEY);
    localStorage.removeItem(this.PROFILE_KEY);

    if (this.currentToken) {
      queueMicrotask(() => this.refreshProfile().subscribe());
    }
  }

  /**
   * Return the auth token strictly bound to this browser tab's session
   */
  getToken(): string | null {
    return this.currentToken || sessionStorage.getItem(this.TOKEN_KEY);
  }

  /**
   * Sync latest user & profile from backend (also detects expired/revoked tokens)
   */
  refreshProfile(): Observable<{ success: boolean; user?: User; profile?: StudentProfile | StaffProfile } | null> {
    if (!this.getToken()) {
      return of(null);
    }
    return this.http.get<{ success: boolean; user: User; profile: StudentProfile | StaffProfile }>(`${this.apiUrl}/me`).pipe(
      tap((res) => {
        if (res && res.success && res.user) {
          sessionStorage.setItem(this.USER_KEY, JSON.stringify(res.user));
          sessionStorage.setItem(this.PROFILE_KEY, JSON.stringify(res.profile));
          this.currentUserSubject.next(res.user);
          this.currentProfileSubject.next(res.profile);
        }
      }),
      catchError(() => of(null))
    );
  }

  updateProfile(profile: StudentProfile | StaffProfile): void {
    if (!profile) return;
    sessionStorage.setItem(this.PROFILE_KEY, JSON.stringify(profile));
    this.currentProfileSubject.next(profile);
  }

  /**
   * Register a new Student account
   */
  registerStudent(payload: {
    name: string;
    email: string;
    password: string;
    rollNumber: string;
    department: string;
    batch?: string;
  }): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.apiUrl}/register/student`, payload).pipe(
      tap((res) => this.handleAuthSuccess(res))
    );
  }

  /**
   * Register a new Staff account
   */
  registerStaff(payload: {
    name: string;
    email: string;
    password: string;
    employeeId: string;
    department: string;
    designation: string;
  }): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.apiUrl}/register/staff`, payload).pipe(
      tap((res) => this.handleAuthSuccess(res))
    );
  }

  /**
   * Universal Login for Student or Staff
   */
  login(credentials: { email: string; password: string; role?: UserRole }): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.apiUrl}/login`, credentials).pipe(
      tap((res) => this.handleAuthSuccess(res))
    );
  }

  /**
   * Request a 6-digit password reset OTP
   */
  forgotPassword(payload: {
    email: string;
    role?: UserRole;
  }): Observable<{ success: boolean; message: string; expiresInMinutes?: number }> {
    return this.http.post<{ success: boolean; message: string; expiresInMinutes?: number }>(
      `${this.apiUrl}/forgot-password`,
      payload
    );
  }

  /**
   * Verify 6-digit OTP and set a new password
   */
  resetPassword(payload: {
    email: string;
    otp: string;
    newPassword: string;
  }): Observable<{ success: boolean; message: string }> {
    return this.http.post<{ success: boolean; message: string }>(
      `${this.apiUrl}/reset-password`,
      payload
    );
  }

  private handleAuthSuccess(res: AuthResponse): void {
    if (res.success && res.token) {
      this.currentToken = res.token;
      sessionStorage.setItem(this.TOKEN_KEY, res.token);
      sessionStorage.setItem(this.USER_KEY, JSON.stringify(res.user));
      sessionStorage.setItem(this.PROFILE_KEY, JSON.stringify(res.profile));
      this.currentUserSubject.next(res.user);
      this.currentProfileSubject.next(res.profile);
    }
  }

  logout(): void {
    this.currentToken = null;
    sessionStorage.removeItem(this.TOKEN_KEY);
    sessionStorage.removeItem(this.USER_KEY);
    sessionStorage.removeItem(this.PROFILE_KEY);
    localStorage.removeItem(this.TOKEN_KEY);
    localStorage.removeItem(this.USER_KEY);
    localStorage.removeItem(this.PROFILE_KEY);
    this.currentUserSubject.next(null);
    this.currentProfileSubject.next(null);
  }

  isAuthenticated(): boolean {
    return !!this.getToken();
  }

  getCurrentUser(): User | null {
    return this.currentUserSubject.value;
  }

  getCurrentProfile(): StudentProfile | StaffProfile | null {
    return this.currentProfileSubject.value;
  }

  getCurrentUserRole(): UserRole | null {
    const user = this.currentUserSubject.value;
    return user ? user.role : null;
  }
}
