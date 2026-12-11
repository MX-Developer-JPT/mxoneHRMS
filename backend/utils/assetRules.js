// Rules every asset write goes through, whichever screen it comes from (Asset Tracking, import, exit clearance, maintenance).
// No database access here, so the rules can be tested on their own.

export const HOLDER_COMMON = '__common__';
export const OUT_OF_SERVICE = ['discarded', 'lost'];             // gone: nobody can be holding it
export const ASSIGNED_STATUSES = ['assigned', 'signed'];
const SIGNATURE_FIELDS = ['signature_url', 'signed_at', 'signed_by_name'];
const ASSET_ROLES = ['hr', 'admin', 'management', 'front_desk_admin'];

const str = (v) => String(v ?? '').trim();
export const istToday = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

/** Who may see every asset and change the register: HR / admin / management / front desk, and the IT and Admin departments. */
export function isAssetStaff({ roles = [], department = '', itClearanceOwner = false } = {}) {
  if (roles.some((r) => ASSET_ROLES.includes(r))) return true;
  const d = str(department).toLowerCase();
  return itClearanceOwner || d === 'it' || d.includes('information technology') || d.includes('admin');
}

/** The only fields an ordinary employee may set on an asset: their own signature acknowledgement. */
export function isOwnAcknowledgement(current, patch, userId) {
  if (!current || current.assigned_to_user_id !== userId || current.status !== 'assigned') return false;
  const allowed = new Set(['status', 'notes', ...SIGNATURE_FIELDS]);
  return patch.status === 'signed' && Object.keys(patch).every((k) => allowed.has(k));
}

/**
 * Keeps holder, status and dates consistent. `current` is the stored record (null on create), `next` the merged record.
 * Returns a new object.
 */
export function normaliseAsset(current, next, today = istToday()) {
  const a = { ...next };
  const before = str(current?.assigned_to_user_id);
  let holder = str(a.assigned_to_user_id);
  let status = str(a.status).toLowerCase() || 'available';

  // Setting a holder on a written-off asset is refused by assetWriteProblem; writing one off takes it back from the holder.
  if (OUT_OF_SERVICE.includes(status)) { holder = ''; a.common_location = ''; }
  a.assigned_to_user_id = holder;

  const holderChanged = !!current && before !== holder;
  if (holderChanged) {
    // a signature belongs to the person who signed — it never follows the asset to the next holder
    for (const f of SIGNATURE_FIELDS) if (a[f]) a[f] = '';
    if (a.return_date === current.return_date) a.return_date = '';
    if (a.is_temporary === current.is_temporary && current.is_temporary) { a.is_temporary = false; a.temporary_reason = ''; }
    if (holder && a.assignment_date === current.assignment_date) a.assignment_date = today;
    if (before && !holder) {
      if (!a.returned_date || a.returned_date === current.returned_date) a.returned_date = today;
    }
  }
  // the condition recorded at hand-back is the condition of the asset
  if (current && a.returned_condition && a.returned_condition !== current.returned_condition && a.condition === current.condition) a.condition = a.returned_condition;

  if (!OUT_OF_SERVICE.includes(status) && status !== 'under_repair') {
    if (!holder) status = 'available';
    else if (holder !== HOLDER_COMMON && !holderChanged && (status === 'signed' || (current && (current.status === 'signed' || a.signed_at)))) status = 'signed';
    else status = 'assigned';
  }
  a.status = status;

  // (a missing assignment date stays blank on registration and import; only a real hand-over, above, stamps today)
  if (!holder) { a.assignment_date = ''; a.return_date = ''; a.is_temporary = false; a.temporary_reason = ''; }
  return a;
}

/** A readable reason the write must be refused, or null. `others` = every other asset. */
export function assetWriteProblem(current, patch, merged, others = []) {
  const changed = (k) => !current || str(merged[k]) !== str(current[k]);
  const code = str(merged.asset_id).toLowerCase();
  if (code && changed('asset_id') && others.some((o) => o.id !== merged.id && str(o.asset_id).toLowerCase() === code)) return `Asset ID ${merged.asset_id} is already used by another asset.`;
  if (patch.purchase_cost !== undefined && str(patch.purchase_cost) !== '' && !(Number(patch.purchase_cost) >= 0)) return 'Purchase cost must be a number, 0 or more.';
  if (str(patch.assigned_to_user_id) && changed('assigned_to_user_id')) {
    const st = str(patch.status ?? current?.status).toLowerCase();
    if (OUT_OF_SERVICE.includes(st)) return `This asset is marked ${st} — set it back to available before assigning it.`;
    if (st === 'under_repair' && current) return 'This asset is under repair — close the repair before assigning it.';
  }
  const from = str(merged.assignment_date).slice(0, 10), to = str(merged.return_date).slice(0, 10);
  if (from && to && (changed('assignment_date') || changed('return_date')) && to < from) return 'The return date cannot be before the assignment date.';
  return null;
}

/** What a maintenance record means for its asset: the patch to apply, or null. `otherOpen` = another repair is still in progress. */
export function assetPatchForMaintenance(asset, logStatus, otherOpen = false) {
  if (!asset || OUT_OF_SERVICE.includes(asset.status)) return null;
  if (logStatus === 'in_progress') return asset.status === 'under_repair' ? null : { status: 'under_repair' };
  if (asset.status !== 'under_repair' || otherOpen || !['completed', 'cancelled', 'deleted'].includes(logStatus)) return null;
  return { status: asset.assigned_to_user_id ? 'assigned' : 'available' };
}

export const assetDeleteProblem = (asset) => (asset?.assigned_to_user_id && asset.assigned_to_user_id !== HOLDER_COMMON
  ? 'This asset is with an employee. Record its return first, or mark it discarded to keep its history.' : null);
