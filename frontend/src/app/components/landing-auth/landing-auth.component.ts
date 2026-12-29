import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../core/services/auth.service';
import { UserRole } from '../../core/models/auth.model';

@Component({
  selector: 'app-landing-auth',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './landing-auth.component.html',
  styleUrls: ['./landing-auth.component.css']
})
export class LandingAuthComponent {
  // Auth State
  authMode: 'login' | 'register' | 'forgot' | 'reset' = 'login';
  selectedRole: UserRole = 'student';

  // Form Fields
  name: string = '';
  email: string = '';
  password: string = '';
  resetOtp: string = '';
  newPassword: string = '';
  confirmNewPassword: string = '';
  
  // Student Specific
  rollNumber: string = '';
  department: string = 'Artificial Intelligence & Data Science';

  // Staff Specific
  employeeId: string = '';
  staffDepartment: string = 'Artificial Intelligence & Data Science';
  designation: string = 'Assistant Professor';

  // UI State
  isLoading: boolean = false;
  errorMessage: string = '';
  successMessage: string = '';

  departments: string[] = [
    'Artificial Intelligence & Data Science',
    'Computer Science Engineering',
    'Electrical & Electronics Engineering',
    'Electronics & Communication Engineering',
    'Information Technology',
    'Mechanical Engineering'
  ];

  designations: string[] = [
    'Assistant Professor',
    'Associate Professor',
    'Professor',
    'Head of Department (HOD)'
  ];

  constructor(private authService: AuthService) {}

  switchRole(role: UserRole): void {
    this.selectedRole = role;
    this.errorMessage = '';
    this.successMessage = '';
  }

  switchMode(mode: 'login' | 'register' | 'forgot' | 'reset'): void {
    this.authMode = mode;
    this.errorMessage = '';
    this.successMessage = '';
    if (mode === 'login' || mode === 'register') {
      this.resetOtp = '';
      this.newPassword = '';
      this.confirmNewPassword = '';
    }
  }

  requestResetCode(): void {
    this.errorMessage = '';
    this.successMessage = '';

    if (!this.email || !this.email.trim()) {
      this.errorMessage = 'Please enter your registered email address.';
      return;
    }

    this.isLoading = true;
    this.authService.forgotPassword({
      email: this.email.trim(),
      role: this.selectedRole
    }).subscribe({
      next: (res) => {
        this.isLoading = false;
        this.successMessage = res.message || 'A 6-digit verification code has been sent to your email.';
        this.authMode = 'reset';
      },
      error: (err) => {
        this.isLoading = false;
        this.errorMessage = err?.error?.message || 'Failed to generate reset code. Please check your email.';
      }
    });
  }

  submitPasswordReset(): void {
    this.errorMessage = '';
    this.successMessage = '';

    if (!this.email || !this.email.trim()) {
      this.errorMessage = 'Registered email address is required.';
      return;
    }
    if (!this.resetOtp || !/^\d{6}$/.test(this.resetOtp.trim())) {
      this.errorMessage = 'Please enter the 6-digit verification code.';
      return;
    }
    if (!this.newPassword || this.newPassword.length < 6) {
      this.errorMessage = 'New password must be at least 6 characters long.';
      return;
    }
    if (this.newPassword !== this.confirmNewPassword) {
      this.errorMessage = 'Passwords do not match.';
      return;
    }

    this.isLoading = true;
    this.authService.resetPassword({
      email: this.email.trim(),
      otp: this.resetOtp.trim(),
      newPassword: this.newPassword
    }).subscribe({
      next: (res) => {
        this.isLoading = false;
        this.password = '';
        this.resetOtp = '';
        this.newPassword = '';
        this.confirmNewPassword = '';
        this.authMode = 'login';
        this.successMessage = res.message || 'Password reset successfully. Please sign in with your new password.';
      },
      error: (err) => {
        this.isLoading = false;
        this.errorMessage = err?.error?.message || 'Failed to reset password. Please check the code and try again.';
      }
    });
  }

  onSubmit(): void {
    if (this.authMode === 'forgot') {
      this.requestResetCode();
      return;
    }
    if (this.authMode === 'reset') {
      this.submitPasswordReset();
      return;
    }

    this.errorMessage = '';
    this.successMessage = '';

    if (!this.email || !this.password) {
      this.errorMessage = 'Please enter your email and password.';
      return;
    }

    this.isLoading = true;

    if (this.authMode === 'login') {
      this.authService.login({
        email: this.email,
        password: this.password,
        role: this.selectedRole
      }).subscribe({
        next: () => {
          this.isLoading = false;
        },
        error: (err) => {
          this.isLoading = false;
          this.errorMessage = err?.error?.message || 'Login failed. Please verify your credentials.';
        }
      });
    } else {
      // Registration Flow
      if (!this.name) {
        this.isLoading = false;
        this.errorMessage = 'Full name is required.';
        return;
      }

      if (this.selectedRole === 'student') {
        const studentRoll = this.rollNumber ? this.rollNumber.trim() : ('STU-' + Math.floor(1000 + Math.random() * 9000));

        this.authService.registerStudent({
          name: this.name.trim(),
          email: this.email.trim(),
          password: this.password,
          rollNumber: studentRoll,
          department: this.department
        }).subscribe({
          next: () => {
            this.isLoading = false;
            this.successMessage = 'Account created successfully! Signing in...';
          },
          error: (err) => {
            this.isLoading = false;
            this.errorMessage = err?.error?.message || 'Failed to create student account.';
          }
        });
      } else {
        // Staff Registration
        const staffEmp = this.employeeId ? this.employeeId.trim() : ('EMP-' + Math.floor(1000 + Math.random() * 9000));

        this.authService.registerStaff({
          name: this.name.trim(),
          email: this.email.trim(),
          password: this.password,
          employeeId: staffEmp,
          department: this.staffDepartment,
          designation: this.designation
        }).subscribe({
          next: () => {
            this.isLoading = false;
            this.successMessage = 'Staff account created successfully! Signing in...';
          },
          error: (err) => {
            this.isLoading = false;
            this.errorMessage = err?.error?.message || 'Failed to create staff account.';
          }
        });
      }
    }
  }
}
