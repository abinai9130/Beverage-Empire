export interface StoreStatus {
  isOpen: boolean;
  label: string;
}

const SCHEDULE: Record<string, { open: number; close: number; closeLabel: string } | null> = {
  Sun: null,
  Mon: { open: 7 * 60, close: 15 * 60, closeLabel: '3:00 PM' },
  Tue: { open: 7 * 60, close: 15 * 60, closeLabel: '3:00 PM' },
  Wed: { open: 7 * 60, close: 15 * 60, closeLabel: '3:00 PM' },
  Thu: { open: 7 * 60, close: 15 * 60, closeLabel: '3:00 PM' },
  Fri: { open: 7 * 60, close: 15 * 60, closeLabel: '3:00 PM' },
  Sat: { open: 9 * 60, close: 14 * 60, closeLabel: '2:00 PM' },
};

const ORDER = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function computeStoreStatus(now = new Date()): StoreStatus {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const day = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
    const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
    const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
    const mins = hour * 60 + minute;
    const today = SCHEDULE[day];

    if (today && mins >= today.open && mins < today.close) {
      return { isOpen: true, label: `Open now · Closes ${today.closeLabel}` };
    }
    if (today && mins < today.open) {
      const openLabel = day === 'Sat' ? '9:00 AM' : '7:00 AM';
      return { isOpen: false, label: `Closed · Opens today ${openLabel}` };
    }
    const idx = ORDER.indexOf(day);
    for (let step = 1; step <= 7; step++) {
      const nextDay = ORDER[(idx + step) % 7];
      if (SCHEDULE[nextDay]) {
        const openLabel = nextDay === 'Sat' ? '9:00 AM' : '7:00 AM';
        return { isOpen: false, label: `Closed · Opens ${nextDay} ${openLabel}` };
      }
    }
    return { isOpen: false, label: 'Mon–Fri 7 AM – 3 PM IST' };
  } catch {
    return { isOpen: false, label: 'Mon–Fri 7 AM – 3 PM IST' };
  }
}
