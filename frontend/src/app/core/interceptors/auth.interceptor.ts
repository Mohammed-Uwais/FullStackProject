import { Injectable, Injector } from '@angular/core';
import {
  HttpRequest,
  HttpHandler,
  HttpEvent,
  HttpInterceptor,
  HttpErrorResponse
} from '@angular/common/http';
import { Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { AuthService } from '../services/auth.service';

@Injectable()
export class AuthInterceptor implements HttpInterceptor {
  constructor(private injector: Injector) {}

  intercept(request: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    const isAuthEndpoint =
      request.url.includes('/api/auth/login') ||
      request.url.includes('/api/auth/register') ||
      request.url.includes('/api/auth/forgot-password') ||
      request.url.includes('/api/auth/reset-password');

    const authService = this.injector.get(AuthService);
    const token = isAuthEndpoint ? null : authService.getToken();

    let clonedRequest = request;
    if (token) {
      clonedRequest = request.clone({
        setHeaders: {
          Authorization: `Bearer ${token}`
        }
      });
    }

    return next.handle(clonedRequest).pipe(
      catchError((error: HttpErrorResponse) => {
        // Clear reactive auth session ONLY on 401 (expired/invalid token), never on 403 (role forbidden)
        if (error.status === 401 && token && !isAuthEndpoint) {
          authService.logout();
        }
        return throwError(() => error);
      })
    );
  }
}
