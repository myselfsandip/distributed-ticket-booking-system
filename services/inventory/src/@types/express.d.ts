export interface GatewayUser {
  id: string;
  email: string;
  role: "customer" | "organizer" | "gate_staff" | "admin";
}

declare global {
  namespace Express {
    interface Request {
      user?: GatewayUser;
      correlationId?: string;
    }
  }
}

export {};
