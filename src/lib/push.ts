import webpush from 'web-push';
import pool from './db';

const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || "BIaIjCGcaiJfKgttkCJk7Go4UPfCn3yx2Czl02L5QHkEOwJ9b0r4nxB5QZ-HKWEzki5owK1D5bTaRorqtVftpqc";
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || "rlQKKMZAfQ4dJgPjzV_0pfntpjlKiNOIo5IfaPg4_cs";

webpush.setVapidDetails('mailto:hello@eleven.ua', vapidPublicKey, vapidPrivateKey);

export async function sendPushToAdmins(payload: any, barberId: string) {
  try {
    // Check settings
    const settingsRes = await pool.query(`SELECT value FROM site_settings WHERE key = 'admin_notify_only_liliya'`);
    const onlyLiliya = settingsRes.rows[0]?.value === 'true';

    // If only Liliya is enabled, and barber is not Liliya (assuming ID 1 is Liliya), skip. 
    // We will assume '1' is Liliya. If barberId is something else, we return.
    if (onlyLiliya && barberId.toString() !== '1') {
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
