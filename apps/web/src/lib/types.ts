export type UserRole = "customer" | "organizer" | "gate_staff" | "admin";

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  avatarUrl: string | null;
  createdAt: string;
  updatedAt?: string;
}

export type EventStatus = "ON_SALE" | "QUEUE_LIVE" | "UPCOMING" | "SOLD_OUT";

export interface TicketTier {
  id: string;
  eventId: string;
  name: string;
  description: string;
  pricePaise: number;
  total: number;
  available: number;
  reserved: number;
  sold: number;
  perks: string[];
}

export interface EventItem {
  id: string;
  organizerId: string;
  organizerName: string;
  title: string;
  subtitle: string;
  description: string;
  category: "Music" | "Tech" | "Comedy" | "Design" | "Sports";
  venue: string;
  city: string;
  startsAt: string;
  doorsOpenAt: string;
  onSaleAt: string;
  status: EventStatus;
  waitingRoomEnabled: boolean;
  coverImage: string;
  tiers: TicketTier[];
  gates: string[];
}

export type SagaStep =
  | "CREATED"
  | "RESERVING"
  | "RESERVED"
  | "PAYMENT_PENDING"
  | "PAID"
  | "COMMITTING"
  | "ISSUING_TICKETS"
  | "CONFIRMED"
  | "FAILED"
  | "RELEASING"
  | "EXPIRED"
  | "REFUNDING"
  | "REFUNDED";

export interface OrderItem {
  id: string;
  tierId: string;
  tierName: string;
  qty: number;
  unitPricePaise: number;
}

export interface SagaTimelineEntry {
  step: SagaStep;
  label: string;
  detail: string;
  timestamp: string;
}

export interface Order {
  id: string;
  userId: string;
  eventId: string;
  eventTitle: string;
  eventVenue: string;
  eventStartsAt: string;
  status: "PENDING" | "CONFIRMED" | "EXPIRED" | "REFUNDED" | "FAILED";
  sagaStep: SagaStep;
  totalPaise: number;
  idempotencyKey: string;
  queueToken?: string;
  reservationExpiresAt: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  items: OrderItem[];
  timeline: SagaTimelineEntry[];
  createdAt: string;
  updatedAt: string;
}

export type TicketStatus = "VALID" | "ADMITTED" | "TRANSFERRED" | "REFUNDED";

export interface Ticket {
  id: string;
  orderId: string;
  eventId: string;
  eventTitle: string;
  eventVenue: string;
  eventCity: string;
  eventStartsAt: string;
  tierId: string;
  tierName: string;
  ownerUserId: string;
  ownerEmail: string;
  status: TicketStatus;
  version: number;
  signedPayload: string;
  qrSignature: string;
  admittedAt?: string;
  admittedGate?: string;
  createdAt: string;
}

export type ScanResultType =
  | "ADMITTED"
  | "ALREADY_USED"
  | "INVALID_SIGNATURE"
  | "VERSION_MISMATCH"
  | "QUEUED_OFFLINE"
  | "DUPLICATE_ADMISSION";

export interface ScanEvent {
  id: string;
  ticketId: string;
  eventId: string;
  eventTitle: string;
  tierName: string;
  gateId: string;
  deviceId: string;
  scannedAtDevice: string;
  receivedAt: string;
  result: ScanResultType;
  note?: string;
  offline?: boolean;
  synced?: boolean;
}

export interface GatewayStatus {
  gateway: "online" | "offline";
  database: "online" | "offline";
  services: {
    inventory: "online" | "offline";
    orders: "online" | "offline";
    payments: "online" | "offline";
    tickets: "online" | "offline";
  };
  timestamp: string;
}
