import { and, eq } from 'drizzle-orm';
import { NextFunction, Request, Response } from 'express';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { verifyPortalToken } from '../lib/portal-auth.ts';
import { UserRole } from '../types/school.ts';

export interface PortalDbUser {
  id: number;
  uid: string;
  portalId: string | null;
  email: string | null;
  displayName: string | null;
  role: UserRole;
  mustChangePassword: boolean;
  tokenVersion: number;
  isActive: boolean;
}

export interface AuthRequest extends Request {
  dbUser?: PortalDbUser;
  user?: {
    uid: string;
    email?: string;
    name?: string;
  };
}

function normalizeUserRole(role: string): UserRole | null {
  if (role === 'director' || role === 'principal' || role === 'teacher' || role === 'student') {
    return role;
  }
  return null;
}

export const requirePortalAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Authentication required.' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return res.status(401).json({ error: 'Unauthorized: Missing token.' });
  }

  // First try signed portal session token
  const portalPayload = verifyPortalToken(token);
  if (portalPayload) {
    try {
      const rows = await db
        .select({
          id: users.id,
          uid: users.uid,
          portalId: users.portalId,
          email: users.email,
          displayName: users.displayName,
          role: users.role,
          mustChangePassword: users.mustChangePassword,
          tokenVersion: users.tokenVersion,
          isActive: users.isActive,
        })
        .from(users)
        .where(eq(users.id, portalPayload.sub))
        .limit(1);

      const userRow = rows[0];
      const validRole = userRow ? normalizeUserRole(userRow.role) : null;
      if (
        !userRow ||
        !validRole ||
        !userRow.isActive ||
        userRow.tokenVersion !== portalPayload.tv ||
        validRole !== portalPayload.role
      ) {
        return res.status(401).json({ error: 'Session expired or revoked. Please log in again.' });
      }

      req.dbUser = {
        ...userRow,
        role: validRole,
      };
      req.user = {
        uid: userRow.uid,
        email: userRow.email ?? undefined,
        name: userRow.displayName ?? undefined,
      };
      return next();
    } catch (error) {
      console.error('Database error verifying portal session:', error);
      return res.status(500).json({ error: 'Unable to verify session.' });
    }
  }

  // Otherwise try Firebase ID token (used for Principal Google Sign-In)
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.uid || !decoded.email) {
      return res.status(401).json({ error: 'Unauthorized: Invalid account token.' });
    }

    const emailLower = decoded.email.toLowerCase();
    const rows = await db
      .select({
        id: users.id,
        uid: users.uid,
        portalId: users.portalId,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        mustChangePassword: users.mustChangePassword,
        tokenVersion: users.tokenVersion,
        isActive: users.isActive,
      })
      .from(users)
      .where(and(eq(users.email, emailLower), eq(users.role, 'principal')))
      .limit(1);

    const userRow = rows[0];
    const validRole = userRow ? normalizeUserRole(userRow.role) : null;
    if (!userRow || !validRole || !userRow.isActive) {
      return res.status(403).json({
        error: 'Access denied: No active portal account matches this Google account.',
      });
    }

    req.dbUser = {
      ...userRow,
      role: validRole,
    };
    req.user = {
      uid: userRow.uid,
      email: userRow.email ?? decoded.email,
      name: userRow.displayName ?? decoded.name,
    };
    return next();
  } catch {
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired token.' });
  }
};

export const requirePasswordChanged = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.dbUser) {
    return res.status(401).json({ error: 'Unauthorized.' });
  }
  if (req.dbUser.mustChangePassword) {
    return res.status(403).json({
      code: 'PASSWORD_CHANGE_REQUIRED',
      error: 'You must change your temporary password before accessing the school portal.',
    });
  }
  return next();
};

export const requireRole = (...allowedRoles: UserRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.dbUser) {
      return res.status(401).json({ error: 'Unauthorized.' });
    }
    if (!allowedRoles.includes(req.dbUser.role)) {
      return res.status(403).json({
        error: 'Forbidden: You do not have permission to access this resource.',
      });
    }
    return next();
  };
};

// Backwards-compatible aliases for Phase 1 routes
export const requireAuth = requirePortalAuth;
export const requirePrincipal = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.dbUser) {
    return res.status(401).json({ error: 'Unauthorized.' });
  }
  if (req.dbUser.mustChangePassword) {
    return res.status(403).json({
      code: 'PASSWORD_CHANGE_REQUIRED',
      error: 'You must change your temporary password before accessing the school portal.',
    });
  }
  if (req.dbUser.role !== 'principal') {
    return res.status(403).json({
      error: 'Forbidden: Only the Principal is authorized for this action.',
    });
  }
  return next();
};

export const requireDirector = (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  if (!req.dbUser) {
    return res.status(401).json({ error: 'Unauthorized.' });
  }
  if (req.dbUser.mustChangePassword) {
    return res.status(403).json({
      code: 'PASSWORD_CHANGE_REQUIRED',
      error: 'You must change your temporary password before accessing the school portal.',
    });
  }
  if (req.dbUser.role !== 'director') {
    return res.status(403).json({
      error: 'Forbidden: Only the Director is authorized for this oversight view.',
    });
  }
  return next();
};
