export const DEPOLAR = [['DIST2F', 'Manisa'], ['DIST2K', 'İzmir'], ['DIST28', 'Salihli']] as const
const AD = new Map<string, string>(DEPOLAR)

export const depotLabel = (kod?: string) => (kod ? (AD.get(kod) ?? kod) : '')
