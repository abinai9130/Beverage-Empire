export interface DrinkCustomization {
  size: 'Regular' | 'Large';
  sweetness: 'Regular' | 'Less Sugar' | 'Unsweetened';
  milk: 'Whole' | 'Oat' | 'Almond' | 'None';
  ice: 'Regular' | 'Less Ice' | 'No Ice';
}

export interface Product {
  id: string;
  productId?: string;
  name: string;
  description: string;
  category: string;
  price: number;
  regularPrice: number;
  stock: number;
  lowStockThreshold?: number;
  active?: boolean;
  image: string;
}

export interface OrderItem {
  productId: string;
  name: string;
  category?: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  customization?: Partial<DrinkCustomization>;
}

export interface OrderPayment {
  status?: string;
  method?: string;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  refundId?: string;
}

export interface Order {
  orderId: string;
  ownerId?: string;
  customerId?: string;
  customerEmail?: string;
  pickupName: string;
  phone?: string;
  items: OrderItem[];
  subtotal: number;
  discountTotal: number;
  total: number;
  couponCode?: string | null;
  loyaltyPointsRedeemed?: number;
  loyaltyPointsEarned?: number;
  status: 'confirmed' | 'preparing' | 'ready' | 'completed' | 'cancelled' | 'refunded';
  payment?: OrderPayment;
  createdAt?: string | { _seconds?: number; seconds?: number };
}

export interface Coupon {
  code: string;
  type: 'percent' | 'flat';
  value: number;
  maxDiscount?: number;
  minOrderTotal?: number;
  usageLimit?: number;
  usedCount?: number;
  active: boolean;
}

export interface CustomerProfile {
  uid?: string;
  displayName?: string;
  email?: string;
  phone?: string;
  orderCount?: number;
  loyaltyPoints: number;
}

export interface AppConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  firestoreDatabaseId: string;
  paymentMode: 'sandbox' | 'razorpay';
  razorpayKeyId: string | null;
}

export interface DailySeriesPoint {
  date: string;
  revenue: number;
  orders: number;
}

export interface TopProductMetric {
  name: string;
  unitsSold: number;
  revenue: number;
}

export interface LowStockMetric {
  name: string;
  stock: number;
  lowStockThreshold: number;
}

export interface AdminAnalytics {
  summary: {
    netRevenue: number;
    activeOrders: number;
    averageOrderValue: number;
    discountsTotal: number;
    refundedTotal: number;
    cancelledOrders: number;
  };
  dailySeries: DailySeriesPoint[];
  topProducts: TopProductMetric[];
  lowStockProducts: LowStockMetric[];
}

export interface FirebaseUserLike {
  uid: string;
  email: string | null;
  displayName: string | null;
  emailVerified?: boolean;
  isAnonymous?: boolean;
  tenantId?: string | null;
  providerData?: Array<{ providerId?: string; email?: string | null }>;
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
}
