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

@Module({
  imports: [PrismaModule],
  controllers: [AuthController],
  providers: [AuthService, AuthRepository, AuthTokenService],
  exports: [AuthTokenService],
})
export class AuthModule {}
