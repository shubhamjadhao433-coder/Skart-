import type { DeliveryLocation } from '../types/order';

export const DELIVERY_LOCATIONS: DeliveryLocation[] = [
  { id: 'loc-mumbai', city: 'Mumbai', state: 'Maharashtra', pincode: '400001', deliverySpeedDaysOffset: 0 },
  { id: 'loc-bengaluru', city: 'Bengaluru', state: 'Karnataka', pincode: '560001', deliverySpeedDaysOffset: 0 },
  { id: 'loc-delhi', city: 'New Delhi', state: 'Delhi', pincode: '110001', deliverySpeedDaysOffset: 0 },
  { id: 'loc-hyderabad', city: 'Hyderabad', state: 'Telangana', pincode: '500001', deliverySpeedDaysOffset: 1 },
  { id: 'loc-pune', city: 'Pune', state: 'Maharashtra', pincode: '411001', deliverySpeedDaysOffset: 0 },
  { id: 'loc-chennai', city: 'Chennai', state: 'Tamil Nadu', pincode: '600001', deliverySpeedDaysOffset: 1 },
  { id: 'loc-kolkata', city: 'Kolkata', state: 'West Bengal', pincode: '700001', deliverySpeedDaysOffset: 1 },
  { id: 'loc-jaipur', city: 'Jaipur', state: 'Rajasthan', pincode: '302001', deliverySpeedDaysOffset: 1 },
];

export const DEFAULT_LOCATION = DELIVERY_LOCATIONS[0];
