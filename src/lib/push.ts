import webpush from 'web-push';
import pool from './db';
import { getServerSecret } from './secrets';

const vapidPublicKey =
  process.env.VAPID_PUBLIC_KEY ||
  'BIaIjCGcaiJfKgttkCJk7Go4UPfCn3yx2Czl02L5QHkEOwJ9b0r4nxB5QZ-HKWEzki5owK1D5bTaRorqtVftpqc';

let vapidConfigured = false;

export async function ensureVapidConfigured(): Promise<boolean> {
  if (vapidConfigured) return true;
  const privateKey = await getServerSecret('vapid_private_key', 'VAPID_PRIVATE_KEY');
  if (!privateKey) return false;
  webpush.setVapidDetails('mailto:hello@eleven.ua', vapidPublicKey, privateKey);
  vapidConfigured = true;
  return true;
}

export async function sendPushToAdmins(payload: any, barberId: string) {
  try {
    if (!(await ensureVapidConfigured())) return;

    const settingsRes = await pool.query(
      `SELECT key, value FROM site_settings WHERE key IN ('admin_notify_only_liliya', 'admin_push_filter')`
    );
    const settingsMap = Object.fromEntries(settingsRes.rows.map((r) => [r.key, r.value]));

    let filter = settingsMap.admin_push_filter;
    if (!filter) {
      filter = settingsMap.admin_notify_only_liliya === 'true' ? 'lilya' : 'all';
    }

    if (filter === 'lilya' && barberId.toString() !== '2' && barberId.toString() !== '1') {
      return;
    }
    if (filter !== 'all' && filter !== 'lilya' && barberId.toString() !== filter) {
      return;
    }

    const subRes = await pool.query(
      `SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE role = 'admin'`
    );
    const subscriptions = subRes.rows;

    const payloadString = JSON.stringify(payload);

    const pushPromises = subscriptions.map((sub) => {
      const pushSubscription = {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      };
      return webpush.sendNotification(pushSubscription, payloadString).catch((e) => {
        if (e.statusCode === 410 || e.statusCode === 404) {
          return pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [sub.endpoint]);
        }
        console.error('Error sending push:', e);
      });
    });

    await Promise.all(pushPromises);
  } catch (err) {
    console.error('sendPushToAdmins error:', err);
  }
}
