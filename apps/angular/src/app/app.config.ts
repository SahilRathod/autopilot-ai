import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { routes } from './app.routes';
import { withHashLocation } from '@angular/router';
import { cloudDemo } from './demo-mode';
export const appConfig: ApplicationConfig = {
  providers: [provideZoneChangeDetection({ eventCoalescing: true }), cloudDemo ? provideRouter(routes, withHashLocation()) : provideRouter(routes)],
};
