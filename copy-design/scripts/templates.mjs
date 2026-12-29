// Reuse has already excluded the shell, embeds and incomplete type measurements.
// Its examples are witnesses, not a frequency sample. Each role gets one vote.
const heading = /^(?:h[1-6]|heading)$/
const roles = new Set(['paragraph','action','link','label','small'])
const factors = ['fontFamily','fontWeight','color','typography']

function hasColor(value) {
  if (!value || /^(?:transparent|none)$|已省略|…|url\(/i.test(value)) return false
  if (/^#(?:[\da-f]{3}0|[\da-f]{6}00)$/i.test(value)) return false
  const alpha = value.includes('/') ? value.split('/').at(-1) : value.split(',')[3]
  return alpha===undefined || parseFloat(alpha)>0
}

function profilesFor(reuse, pageCount) {
  const pages = Array.from({length:pageCount},()=>new Map())
  for (const [typographyIndex,{style,contexts}] of reuse.typography.entries()) {
    if (!style.fontFamily || !style.fontWeight || !style.fontSize || !style.lineHeight) continue
    for (const {role,examples} of contexts) {
      if (!roles.has(role) && !heading.test(role)) continue
      for (const {page,node,color} of examples) {
        const byRole = pages[page]
        if (!byRole) continue
        if (!byRole.has(role)) byRole.set(role,new Map())
        const variants = byRole.get(role)
        const variant = {typographyIndex,node}
        if (hasColor(color)) variant.color=color
        const key = JSON.stringify([typographyIndex,variant.color])
        if (!variants.has(key)) variants.set(key,variant)
      }
    }
  }
  return pages.map((byRole,page)=>({page,roles:[...byRole].map(([role,variants])=>
    ({role,variants:[...variants.values()]}))}))
}

// Keep the full CSS in reuse.typography. Profiles need only its zero-based
// index and an example node, even if a long stack occurs on every page.
function measurements({page,roles},rows) {
  function read({typographyIndex,color}) {
    const {fontFamily,fontWeight,fontSize,lineHeight,letterSpacing,fontStyle,fontVariationSettings} =
      rows[typographyIndex].style
    return {fontFamily,fontWeight,color,typography:[fontSize,lineHeight,letterSpacing,fontStyle,fontVariationSettings]}
  }
  return {page,roles:roles.map(({role,variants})=>({role,variants:variants.map(read)}))}
}

function values(variants, keys) {
  return new Set(variants.filter(v=>keys.every(k=>v[k]!==undefined))
    .map(v=>JSON.stringify(keys.map(k=>v[k]))))
}

function overlap(a,b) {
  return [...a].some(value=>b.has(value))
}

function compareRole({role,variants:a},{variants:b}) {
  const shared = [], different = [], missing = []
  for (const key of factors) {
    const left = values(a,[key]), right = values(b,[key])
    if (!left.size || !right.size) missing.push(key)
    else if (overlap(left,right)) shared.push(key)
    else different.push(key)
  }
  // Independent intersections could assemble a font, weight and color that
  // were never observed together. Require one actual variant on both pages.
  const aligned = shared.length>=3 && shared.includes('fontFamily') &&
    overlap(values(a,shared),values(b,shared))
  const status = aligned ? 'similar' : different.length>=2 ? 'different' : 'mixed'
  return {role,shared,different,missing,status}
}

function compareProfiles(a,b) {
  const evidence = []
  for (const left of a.roles) {
    const right = b.roles.find(r=>r.role===left.role)
    if (right) evidence.push(compareRole(left,right))
  }
  const matches = evidence.filter(e=>e.status==='similar')
  const conflicts = evidence.filter(e=>e.status==='different')
  // One unusual display title is not a template boundary. Leave conflicting
  // body roles visible for review even when other elements are shared.
  let status = 'mixed'
  if (evidence.length<2) status='insufficient'
  else if (matches.length>=2 && conflicts.length<=1 && conflicts.every(e=>heading.test(e.role))) status='similar'
  else if (!matches.length && conflicts.length>=2) status='different'
  return {pages:[a.page,b.page],status,evidence}
}

export function detectTemplates(reuse,pageCount) {
  const profiles = profilesFor(reuse,pageCount)
  const measured = profiles.map(profile=>measurements(profile,reuse.typography))
  const pairs = [], peers = profiles.map(()=>new Set())
  for (let i=0;i<pageCount;i++) for (let j=i+1;j<pageCount;j++) {
    const pair = compareProfiles(measured[i],measured[j])
    pairs.push(pair)
    if (pair.status==='similar') {
      peers[i].add(j)
      peers[j].add(i)
    }
  }
  // A page similar to incompatible neighbors is a bridge. Withhold it from
  // groups without discarding the pairwise evidence or choosing by input order.
  for (const {pages:[a,b],status} of pairs) {
    if (status==='similar') continue
    for (const page of peers[a]) if (peers[b].has(page)) profiles[page].ambiguous=true
  }
  const groups = [], assigned = new Set()
  for (const {page,ambiguous} of profiles) {
    if (assigned.has(page) || ambiguous) continue
    const pages = [page,...peers[page]].filter(p=>!profiles[p].ambiguous)
    if (pages.length<2) continue
    groups.push({pages})
    for (const p of pages) assigned.add(p)
  }
  return {profiles,groups,pairs}
}
