// Older State reports can identify a carried load without an observation flag.
// An empty inventory needs positive evidence.
export function reportedInventory(items, observed) {
  const known = Array.isArray(items) && observed !== false && (observed === true || items.length > 0)
  return { loads: known ? items : [], loadsReported: known }
}
