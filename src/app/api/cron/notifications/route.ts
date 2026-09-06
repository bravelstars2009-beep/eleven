import { NextRequest, NextResponse } from 'next/server';
import { ensureSchema } from '@/lib/schema';
import {
  sendDueReminders,
  sendReviewRequests,
  applyRecurringPayroll,
  sendPayrollReminder,
} from '@/lib/notifications';
import { alertLowStock } from '@/lib/inventory';

export const dynamic = 'force-dynamic';

/**
 * Єдина точка автоматизації. Викликати кожні 15–30 хвилин
 * (Render Cron Job, cron-job.org, Vercel Cron):
 *   GET /api/cron/notifications?key=CRON_SECRET
 *
 * Повторні виклики безпечні: кожне повідомлення відправляється лише раз
 * (унікальний індекс у notification_log).
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const key = new URL(req.url).searchParams.get('key') || req.headers.get('x-cron-key');
    if (key !== secret) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    await ensureSchema();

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
