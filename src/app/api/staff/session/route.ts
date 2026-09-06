import { NextResponse } from 'next/server';
import { currentStaff } from '@/lib/auth';
import { PERMISSIONS, can, roleLabel } from '@/lib/roles';

export const dynamic = 'force-dynamic';

/** Легкий ендпоінт: хто я і що мені дозволено. Використовується для показу вкладок. */
export async function GET() {
  const staff = await currentStaff();

  if (!staff) {
    return NextResponse.json({ signedIn: false, permissions: [] });
  }

  return NextResponse.json({
    signedIn: true,
    email: staff.email,
    name: staff.name,
    role: staff.role,
    roleLabel: roleLabel(staff.role),
    barberId: staff.barberId,
    permissions: PERMISSIONS.filter((p) => can(staff.role, p)),
  });
}
