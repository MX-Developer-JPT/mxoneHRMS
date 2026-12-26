// Sick leave is for Manager, Senior Manager and above only. The job title decides: an Assistant or Deputy Manager and anyone
// below (Senior Executive, Executive, engineers, interns …) is not eligible. The tier is used only when no title is recorded.
export function sickLeaveEligible(emp) {
  const title = String(emp?.designation || '').toLowerCase().replace(/[._-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (emp?.employment_type === 'intern' || emp?.designation_tier === 'intern' || /\bintern\b|\btrainee\b/.test(title)) return false;
  if (!title) return ['manager', 'territory_manager', 'general_manager', 'director'].includes(emp?.designation_tier);
  if (/\b(assistant|secretary|ea|pa) to\b|executive assistant/.test(title)) return false;       // "… to the Director" is not a director
  if (/general manager|\b(agm|dgm|gm)\b|director|vice president|\bvp\b|\bhead\b|\bhod\b|\bchief\b|\bc[etfom]o\b|founder|president/.test(title)) return true;
  if (/\b(assistant|asst|deputy|dy)\b( \w+){0,3} manager|manager trainee/.test(title)) return false;
  return /\bmanager\b|\b(asm|rsm|zsm|tsm)\b/.test(title);
}
export const SICK_LEAVE_MESSAGE = 'Sick Leave is available only to Manager, Senior Manager and above.';
