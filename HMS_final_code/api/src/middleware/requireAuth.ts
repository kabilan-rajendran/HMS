import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

type JwtPayload = { userId: number; role: string };

export function requireAuth(allowedRoles?: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers['authorization'] ?? '';
    const headerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const queryToken = typeof (req.query as any).token === 'string' ? ((req.query as any).token as string) : null;
    const token = headerToken ?? queryToken;

    if (!token) {
      return res.status(401).json({ error: 'Missing or invalid token' });
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      return res.status(500).json({ error: 'Server misconfiguration' });
    }

    try {
      const decoded = jwt.verify(token, secret) as JwtPayload;
      req.user = { id: decoded.userId, role: decoded.role };

      if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(req.user.role)) {
        return res.status(403).json({ error: 'Forbidden' });
      }

      return next();
    } catch (_err) {
      return res.status(401).json({ error: 'Invalid token' });
    }
  };
}

export default requireAuth;


