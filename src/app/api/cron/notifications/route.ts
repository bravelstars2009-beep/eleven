import { NextRequest, NextResponse } from 'next/server';
import { ensureSchema } from '@/lib/schema';
import { getServerSecret, safeTokenEqual } from '@/lib/secrets';
import {
  sendDueReminders,
  sendReviewRequests,
  applyRecurringPayroll,
  sendPayrollReminder,
} from '@/lib/notifications';
import { alertLowStock } from '@/lib/inventory';

export const dynamic = 'force-dynamic';

/**
 * Єдина точка автоматизації. Викликати кожні 15–30 хвилин із секретом:
 *   GET /api/cron/notifications (заголовок x-cron-key або ?key=CRON_SECRET)
 */
export async function GET(req: NextRequest) {
  await ensureSchema();
  const expected = await getServerSecret('cron_secret', 'CRON_SECRET');
  const provided = req.headers.get('x-cron-key') || new URL(req.url).searchParams.get('key');

  if (!expected || !safeTokenEqual(provided, expected)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const [reminders, reviews, lowStock, recurring, payrollReminder] = await Promise.all([
      sendDueReminders(),
      sendReviewRequests(),
      alertLowStock(),
      applyRecurringPayroll(),
      sendPayrollReminder(),
    ]);

    return NextResponse.json({
      success: true,
      reminders,
      reviews,
      lowStock,
      recurring,
      payrollReminder,
    });
  } catch (err) {
    console.error('Cron notifications error:', err);
    return NextResponse.json({ error: 'Internal Error' }, { status: 500 });
  }
}
