// Only an admin may reset an admin's password or change an admin's role. Otherwise HR could demote an admin
// and then reset the password of what is by then an ordinary account.
export const ADMIN_ONLY_MESSAGE = 'Only an admin can change an admin account';

export const isAdminAccount = (user) => !!user && [user.role, user.custom_role].includes('admin');

export async function isAdminUser(userId, one) {
  return isAdminAccount(await one('SELECT role, custom_role FROM users WHERE id=$1', [userId]));
}
