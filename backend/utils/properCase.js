// Names, designations, departments and places are often typed in capitals in the masters. On letters and emails a value
// typed wholly in capitals is written normally ("SR TERRITORY MANAGER" → "Sr Territory Manager"); anything that already
// has a small letter is left exactly as typed.

// stay in capitals
const ACRONYMS = new Set(['HR', 'IT', 'QA', 'QC', 'QMS', 'EHS', 'HSE', 'MIS', 'ERP', 'SAP', 'CRM', 'EV', 'BMS', 'PCB', 'PPC', 'PDI', 'NPD', 'NPI', 'SCM', 'OEM', 'AI', 'UI', 'UX', 'SEO',
  'CEO', 'CFO', 'COO', 'CTO', 'CMO', 'CHRO', 'MD', 'ED', 'VP', 'AVP', 'SVP', 'EVP', 'GM', 'AGM', 'DGM', 'SGM', 'KAM', 'ASM', 'RSM', 'TSM', 'ZSM', 'NSM', 'ISO', 'EPR', 'OT', 'UP', 'NCR', 'USA', 'UAE', 'II', 'III', 'IV', 'VI', 'VII']);
// short forms that are written as words although they have no vowel
const SHORT_WORDS = new Set(['SR', 'JR', 'MR', 'MRS', 'MS', 'DR', 'DY', 'MGR', 'ST', 'NR', 'SH', 'SMT', 'KR', 'PVT', 'LTD', 'MFG', 'DEPT']);
const SMALL_WORDS = new Set(['OF', 'AND', 'THE', 'FOR', 'IN', 'AT', 'TO']);

export function properCase(value) {
  const s = String(value ?? '');
  if (/[a-z]/.test(s)) return s;
  return s.replace(/[A-Z]+(?:['’][A-Z]+)?/g, (word, at) => {
    const lower = word.toLowerCase();
    if (/\d$/.test(s.slice(0, at)) && /^(ST|ND|RD|TH)$/.test(word)) return lower;
    if (ACRONYMS.has(word)) return word;
    if (at > 0 && SMALL_WORDS.has(word)) return lower;
    if (word.length > 1 && word.length <= 4 && !/[AEIOUY]/.test(word) && !SHORT_WORDS.has(word)) return word;
    // O'NEIL → O'Neil, but MANAGER'S → Manager's
    return lower.replace(/^[a-z]|(?<=^[a-z]['’])[a-z]/g, (c) => c.toUpperCase());
  });
}
