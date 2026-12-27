/**
 * Authentication (ADR-006).
 *
 * `AuthTokenService` is exported because the global `JwtAuthGuard` depends on
 * it, and that guard is registered in the root module: a guard that could not
 * resolve its dependency would fail at boot rather than at the first request,
 * which is the failure order you want.
 */

import { Module } from '@nestjs/common';

import { PrismaModule } from '../../prisma/prisma.module.js';

import { AuthRepository } from './auth.repository.js';
import { AuthService } from './auth.service.js';
import { AuthTokenService } from './auth-token.service.js';
import { AuthController } from './presentation/auth.controller.js';
import { DemoLoginRateGuard } from './presentation/demo-login-rate.guard.js';

@Module({
  imports: [PrismaModule],
  controllers: [AuthController],
  providers: [AuthService, AuthRepository, AuthTokenService, DemoLoginRateGuard],
  // `AuthRepository` is exported too: `POST /agent-runs` re-reads the user
  // before setting the agent loose, because a twelve-hour token would otherwise
  // outlive a deactivation by up to twelve hours on the one route that matters.
  exports: [AuthTokenService, AuthRepository],
})
export class AuthModule {}
