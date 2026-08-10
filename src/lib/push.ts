import webpush from 'web-push';
import pool from './db';

const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || "BIaIjCGcaiJfKgttkCJk7Go4UPfCn3yx2Czl02L5QHkEOwJ9b0r4nxB5QZ-HKWEzki5owK1D5bTaRorqtVftpqc";
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || "rlQKKMZAfQ4dJgPjzV_0pfntpjlKiNOIo5IfaPg4_cs";

webpush.setVapidDetails('mailto:hello@eleven.ua', vapidPublicKey, vapidPrivateKey);

export async function sendPushToAdmins(payload: any, barberId: string) {
  try {
    // Check settings
    const settingsRes = await pool.query(`SELECT key, value FROM site_settings WHERE key IN ('admin_notify_only_liliya', 'admin_push_filter')`);
    const settingsMap = Object.fromEntries(settingsRes.rows.map(r => [r.key, r.value]));
    
    // Fallback to legacy field if new field is not present
    let filter = settingsMap.admin_push_filter;
    if (!filter) {
      filter = settingsMap.admin_notify_only_liliya === 'true' ? 'lilya' : 'all';
    }

    if (filter === 'lilya' && barberId.toString() !== '1') {
      return;
    }
    if (filter !== 'all' && filter !== 'lilya' && barberId.toString() !== filter) {
      return;
    }

    // Get all admin subscriptions
    const subRes = await pool.query(`SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE role = 'admin'`);
    const subscriptions = subRes.rows;

    const payloadString = JSON.stringify(payload);

    const pushPromises = subscriptions.map(sub => {
      const pushSubscription = {
        endpoint: sub.endpoint,
        keys: {
          p256dh: sub.p256dh,
          auth: sub.auth
        }
      };
      return webpush.sendNotification(pushSubscription, payloadString).catch(e => {
        if (e.statusCode === 410 || e.statusCode === 404) {
          // Subscription has expired or is no longer valid
          return pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [sub.endpoint]);
        }
        console.error('Error sending push:', e);
      });
    });

    await Promise.all(pushPromises);
  } catch (err) {
    console.error("sendPushToAdmins error:", err);
  }
}
