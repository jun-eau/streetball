/* =========================================================================
 * TIER 0 LEAF MODULE — Pure static data tables & physics constants
 * ZERO imports from other project modules.
 * ========================================================================= */

export const BASE_BALLS = {
  standard: { id: 'standard', name: 'Standard',    icon: '🏀', color: '#F26A1B', radius: 17,   desc: 'Balanced throw. Pure baseline.' },
  heavy:    { id: 'heavy',    name: 'Iron Ball',   icon: '🪨', color: '#64748B', radius: 17,   desc: 'Heavy throw. +4 every make; ignores wind & smashes blockers + 1 bumper.', superName: 'Titan Iron',      superDesc: '+8 every make, smashes 2 bumpers + heavy net whip!' },
  super:    { id: 'super',    name: 'Bouncy Ball', icon: '🟣', color: '#D946EF', radius: 17,   desc: 'Ultra bouncy. +1x multiplier for every bounce.',                         superName: 'Turbo Bounce',    superDesc: 'Ultra bouncy with +2x multiplier for every bounce!' },
  ghost:    { id: 'ghost',    name: 'Ghost Ball',  icon: '👻', color: '#A78BFA', radius: 17,   desc: 'Phases through obstacles & backboard; +1x per object phased.',           superName: 'Phantom Ball',    superDesc: '+2x multiplier for every obstacle or board phased!' },
  ring:     { id: 'ring',     name: 'Ring Ball',   icon: '🪐', color: '#E879F9', radius: 17,   desc: 'Drops a vivid x4 Ring at its peak for your next shot.',                       superName: 'Gold Ring Ball',  superDesc: 'Drops a persistent x4 Gold Ring that stays active for every shot all round!' },
  dart:     { id: 'dart',     name: 'Dart Ball',   icon: '☄️', color: '#06B6D4', radius: 12.5, desc: 'Small, fast low-gravity laser. Ignores wind & threads tight gaps.',      superName: 'Laser Dart',      superDesc: 'Flatter 0.58x gravity +6 base pts on clean Swish!' },
  split:    { id: 'split',    name: 'Split Ball',  icon: '🫧', color: '#38BDF8', radius: 17,   desc: 'Splits into 2 balls right at its peak.',                                 superName: 'Triple Split',    superDesc: 'Splits into 3 balls right at its peak!' },
  magnet:   { id: 'magnet',   name: 'Magnet Ball', icon: '🧲', color: '#EF4444', radius: 17,   desc: 'Locks onto the hoop at its peak and curves straight to the rim.',        superName: 'Super Magnet',    superDesc: 'Stronger full-court high-arc lock +4 base pts on clean Swish!' },
  drop:     { id: 'drop',     name: 'Drop Ball',     icon: '⚓', color: '#1D4ED8', radius: 17,   desc: 'Stops horizontally at its peak and drops straight down.',                   superName: 'Meteor Drop',     superDesc: 'Faster plunge, smashes obstacles below & scores x2!' },
  straight: { id: 'straight', name: 'Straight-Shot', icon: '🎱', color: '#F8FAFC', radius: 15.5, desc: 'Zero-gravity line drive; ignores wind. +3 base pts on makes & x1.5 on any bank or bounce make.',     superName: 'Railgun',         superDesc: 'Keeps +3 base; smashes Glass & Blockers at full speed + x2 on any bank or bounce make!' },
  boomerang: { id: 'boomerang', name: 'Boomerang', icon: '🪃', color: '#B45309', radius: 19.5, desc: 'Unlimited aim line! Ignores wind & curves strongly toward the hoop after its peak.', superName: 'Horseshoe', superDesc: 'Ringer! Hitting the rim stops the ball & scores a ringer bonus (+4 base & x1.5)!' }
};

export const SPECIAL_BALL_IDS = ['heavy', 'super', 'ghost', 'ring', 'dart', 'split', 'magnet', 'drop', 'straight', 'boomerang'];

export const PLAYSTYLES = [
  {
    id: 'rainmaker',
    name: 'Rainmaker',
    icon: '🌧️',
    levels: [
      'Unlocks gold sky line; high-arc makes +5 & x2.',
      'x2.5 + high-arc Swish refunds ball.',
      'x3 + refunds ball & spawns x2 Ring.'
    ]
  },
  {
    id: 'wall_rider',
    name: 'Wall Rider',
    icon: '🧱',
    levels: [
      'Unlocks Left Wall bounce (0.75) + x1.5.',
      'Bouncier Left Wall (0.88) + x2.',
      'Super-bouncy Left Wall (1.02 speed boost) + x3.'
    ]
  },
  {
    id: 'alley_oop',
    name: 'Alley-Oop',
    icon: '🤸',
    levels: [
      'Whole floor is a spring pad; +1x per floor bounce (up to 2).',
      '+1.5x per floor bounce (up to 3) + higher floor launch.',
      '+2x per floor bounce (up to 4) + floor bounce arcs toward rim.'
    ]
  },
  {
    id: 'pure_sniper',
    name: 'Pure Sniper',
    icon: '🎯',
    levels: [
      'Zero-bounce non-split Swishes stack +0.75x streak (max x3.5). Only misses reset.',
      'Max x5 streak (+0.75x per Pure Swish).',
      'Max x7 + every 3rd Pure Swish refunds ball.'
    ]
  },
  {
    id: 'pinball_wizard',
    name: 'Pinball Wizard',
    icon: '🕹️',
    levels: [
      '+2 spaced bumpers; +5 pts per bumper/blocker hit & +0.5x per bounce.',
      '+8 pts per bumper/blocker hit & +0.75x per bounce.',
      '+3 bumpers; +12 pts per bumper/blocker hit & +1x per bounce.'
    ]
  },
  {
    id: 'bank_shot_pro',
    name: 'Bank Shot Pro',
    icon: '🪟',
    levels: [
      'Backboard banks count as Swishes +4 base & x1.5.',
      '+8 base & x2 + softer forgiving backboard.',
      '+12 base & x2.5 + bank makes spawn x2 Ring.'
    ]
  },
  {
    id: 'roof_shot',
    name: 'Roof Shot',
    icon: '🌈',
    levels: [
      'Permanent Bouncy Ceiling; roof banks x1.75.',
      'x2.25 + rightward ceiling speed boost.',
      'x3 + roof hit turns ball into blocker/glass smasher.'
    ]
  },
  {
    id: 'ring_master',
    name: 'Ring Master',
    icon: '🔔',
    levels: [
      'Guarantees a wider starting Ring every court; Swishes spawn a Ring (+3 base, x2.5+, stacks to x16).',
      'Any make spawns a Ring (up to 3 active); +5 base & x3+ per Ring (stacks to x32).',
      'Rings never vanish all round (up to 4 spawned); +8 base & x4 per Ring (stacks to x64).'
    ]
  },
  {
    id: 'gravity_slam',
    name: 'Gravity Slam',
    icon: '⬇️',
    levels: [
      'Tap high mid-air to slam down; slammed makes +6 base & x1.5 + wider rim forgiveness.',
      '+12 base & x2 + wider rim forgiveness; slammed rim-ins count as Swishes.',
      '+18 base & x2.25 + slam pulls airborne balls toward rim center.'
    ]
  }
];

export const CORE_PERKS = [
  { id: 'long_sight',    maxStacks: 1, incompatibleWith: ['short_aim'], gold: true,  name: 'Long Sight',    icon: '🔭', desc: 'Projects aiming line past the peak.' },
  { id: 'soft_rim',      maxStacks: 2, incompatibleWith: [],            gold: false, name: 'Soft Rim',      icon: '🪶', desc: 'Softer rim bounces that settle and roll in easier.' },
  { id: 'extra_ball',    maxStacks: 3, incompatibleWith: [],            gold: false, name: 'Extra Ball',    icon: '🧺', desc: '+1 Ball in your rack every round.' },
  { id: 'clutch_closer', maxStacks: 1, incompatibleWith: [],            gold: false, name: 'Clutch Closer', icon: '⏱️', desc: 'Last ball in your rack is worth x2.5.' },
  { id: 'quick_fire',    maxStacks: 1, incompatibleWith: [],            gold: true,  name: 'Quick Fire',    icon: '🔥', desc: 'On Fire (x2) triggers after 2 Swishes instead of 3.' },
  { id: 'heavy_hitter',  maxStacks: 1, incompatibleWith: [],            gold: false, name: 'Heavy Hitter',  icon: '🔨', desc: 'Smash & Shatter bonuses +6; Iron Ball throws +10% harder & +2 dunk pts.' },
  { id: 'hot_hand',      maxStacks: 1, incompatibleWith: [],            gold: false, name: 'Hot Hand',      icon: '🖐️', desc: 'Consecutive makes (2+) stack +0.2x multiplier per shot (max x3.0) until a miss.' },
  { id: 'big_backboard', maxStacks: 2, incompatibleWith: [],            gold: false, name: 'Big Backboard', icon: '📐', desc: 'Backboard grows +40% taller (stacks to +80%).' },
  { id: 'sweet_spot',    maxStacks: 1, incompatibleWith: [],            gold: true,  name: 'Sweet Spot',    icon: '📌', desc: 'Hitting the front of the backboard banks straight into the center of the hoop!' },
  { id: 'overkill_bank', maxStacks: 2, incompatibleWith: [],            gold: true,  name: 'Overkill Bank', icon: '🏦', desc: 'Carry excess pts to next round (max 30% of next goal). Stack 2: Unused balls boost carryover +15% each (max 50% of next goal).' },
  { id: 'full_arsenal',  maxStacks: 1, incompatibleWith: [],            gold: true,  name: 'Full Arsenal',  icon: '🧰', desc: '+1 Base Score per unique Special Ball in your rack (+1 more per Super Ball unlocked).' }
];

export const RISK_REWARDS = [
  { id: 'base_plus8',      name: 'Base Power',     icon: '⚡', plus: '+ 10 Base Score on every make' },
  { id: 'all_x25',         name: 'Big Multiplier', icon: '💥', plus: '+ All shots worth x2.5' },
  { id: 'swish_x2',        name: 'Big Swish',      icon: '💎', plus: '+ Swishes worth x2' },
  { id: 'swish_refund',    name: 'Swish Refund',   icon: '♻️', plus: '+ Swishes refund ball' },
  { id: 'extra_balls2',    name: 'Heavy Rack',     icon: '📦', plus: '+ 2 extra balls every round' },
  { id: 'goal_discount30', name: 'Easy Street',    icon: '🏷️', plus: '+ All round goals 30% lower' },
  { id: 'fourth_slot',     name: '4th Playstyle',  icon: '➕', plus: '+ Unlocks a 4th Playstyle slot' }
];

export const RISK_DOWNSIDES = [
  { id: 'cap_lv2',       name: 'Level Cap',        minus: '- Playstyles capped at Lv.2' },
  { id: 'short_aim',     name: 'Short Sight',      minus: '- Shorter aim line (65%)' },
  { id: 'tiny_rim',      name: 'Tiny Rim',         minus: '- Rim is 15% narrower' },
  { id: 'swish_only',    name: 'Swish or Nothing', minus: '- Rim-ins score 0' },
  { id: 'heavy_quota',   name: 'Heavy Quota',      minus: '- All round goals +20% higher' },
  { id: 'no_mulligans',  name: 'No Mulligans',     minus: '- No Rerolls in drafts' },
  { id: 'tunnel_vision', name: 'Tunnel Vision',    minus: '- Drafts only offer 2 cards' }
];

export const TEMP_BOOSTS = [
  { id: 'power_shot',   rounds: 3, name: 'Power Shot',   icon: '🚀', desc: '1.35x shot power + 3 base pts on every make!' },
  { id: 'loaded_rack',  rounds: 2, name: 'Loaded Rack',  icon: '🎒', desc: '+2 temporary balls added to your rack.' },
  { id: 'mega_rim',     rounds: 3, name: 'Mega Rim',     icon: '⭕', desc: 'Rim grows +40% wider.' },
  { id: 'bouncy_roof',  rounds: 2, name: 'Bouncy Roof',  icon: '☂️', desc: 'Adds a Bouncy Ceiling strip to the court.' },
  { id: 'double_fever', rounds: 2, name: 'Double Fever', icon: '✨', desc: 'All points x2 for the next 2 rounds!' }
];

export const ALL_PERKS = [...CORE_PERKS];

export const BIOMES = [
  { id: 'sunset',   name: 'Sunset Streetball',    sky: ['#0B1021', '#1D2040', '#70364A', '#C85A32'], floor: ['#1B1F30', '#0F121D'], accent: '#F97316', banner: 'linear-gradient(135deg,#70364A,#C85A32)' },
  { id: 'neon',     name: 'Midnight Neon',        sky: ['#030308', '#09071A', '#1A0B33', '#360F4F'], floor: ['#100D22', '#060510'], accent: '#22D3EE', banner: 'linear-gradient(135deg,#1A0B33,#0E7490)' },
  { id: 'pier',     name: 'Golden Hour Pier',     sky: ['#161A38', '#42335E', '#BD583B', '#F5A142'], floor: ['#30221A', '#18110C'], accent: '#FBBF24', banner: 'linear-gradient(135deg,#BD583B,#F5A142)' },
  { id: 'subway',   name: 'Subway Underpass',     sky: ['#0B0F14', '#141921', '#1E2530', '#27303D'], floor: ['#17191E', '#0B0C0F'], accent: '#FACC15', banner: 'linear-gradient(135deg,#1E2530,#475569)' },
  { id: 'zerog',    name: 'Zero-G Sky Arena',     sky: ['#02050E', '#0B132B', '#171544', '#26216B'], floor: ['#0B132B', '#020617'], accent: '#38BDF8', banner: 'linear-gradient(135deg,#171544,#0369A1)' },
  { id: 'snowy',    name: 'Snowy Mountain Lodge', sky: ['#091024', '#162547', '#2B426B', '#4A638A'], floor: ['#1E293B', '#0F172A'], accent: '#93C5FD', banner: 'linear-gradient(135deg,#1E3A5F,#4A638A)' },
  { id: 'volcanic', name: 'Volcanic Foundry',     sky: ['#100505', '#240A08', '#4A120A', '#8A240E'], floor: ['#1F0C09', '#0D0403'], accent: '#FB923C', banner: 'linear-gradient(135deg,#4A120A,#B91C1C)' },
  { id: 'tokyo',    name: 'Rainy Tokyo Alley',    sky: ['#060D1A', '#0D1B2E', '#142B42', '#1C3B57'], floor: ['#0B1522', '#050A12'], accent: '#F472B6', banner: 'linear-gradient(135deg,#0D1B2E,#BE185D)' },
  { id: 'redrock',  name: 'Red Rock Mirage',      sky: ['#120E29', '#4A1D4B', '#B84546', '#E88A4F'], floor: ['#42211C', '#1F0F0D'], accent: '#F59E0B', banner: 'linear-gradient(135deg,#7C2D12,#EA580C)' },
  { id: 'sakura',   name: 'Sakura Courtyard',     sky: ['#15122B', '#2F214A', '#6D3E63', '#C97B84'], floor: ['#232230', '#12121B'], accent: '#F472B6', banner: 'linear-gradient(135deg,#4C1D42,#DB2777)' },
  { id: 'emerald',  name: 'Emerald Penthouse',    sky: ['#041412', '#072924', '#0D433B', '#186352'], floor: ['#111A18', '#070C0B'], accent: '#EAB308', banner: 'linear-gradient(135deg,#064E3B,#CA8A04)' },
  { id: 'abyssal',  name: 'Abyssal Glass Dome',   sky: ['#031124', '#062642', '#0A4466', '#106A8A'], floor: ['#0D1D2C', '#060F18'], accent: '#22D3EE', banner: 'linear-gradient(135deg,#0C4A6E,#0891B2)' },
  { id: 'bobomb',   name: 'Bob-omb Battlefield',  sky: ['#12367A', '#1E5BB8', '#3F8EE0', '#87C8F5'], floor: ['#1F5127', '#13331A'], accent: '#4ADE80', banner: 'linear-gradient(135deg,#1D4ED8,#16A34A)' }
];

export const TOY_META = {
  ring:    { icon: '🟡', label: 'Bonus Ring' },
  bumpers: { icon: '🔵', label: 'Bumpers' },
  pad:     { icon: '🟦', label: 'Bounce Pad',    pill: 'BOUNCE PAD' },
  roof:    { icon: '🌈', label: 'Bouncy Roof',   pill: 'BOUNCY ROOF' },
  wind:    { icon: '💨', label: 'Wind' },
  glass:   { icon: '🧊', label: 'Glass Wall',    pill: 'SHATTER GLASS' },
  blocker: { icon: '🚧', label: 'Blocker' },
  shield:  { icon: '🔒', label: 'Shield Switch', pill: 'SHOOT TO UNLOCK' },
  lowg:    { icon: '🫧', label: 'Low-G Bubble',  pill: 'LIFT ZONE' },
  portals: { icon: '🌀', label: 'Portals',       pill: 'BLUE -> ORANGE' },
  boost:   { icon: '⏩', label: 'Boost Ring',    pill: 'SPEED BOOST' }
};

export const OVERTIME_TWISTS = ['LOW-G', 'BOUNCY FLOOR', 'DOUBLE RINGS', 'STRONG WIND'];

export const GAUNTLET_ROUNDS = 15;

export const GAUNTLET_TARGETS = [8, 11, 15, 18, 24, 31, 42, 55, 70, 90, 115, 148, 190, 250, 330];

export function getCourtPosition(r) {
  return ((Math.max(1, r) - 1) % 3) + 1;
}

export function isOvertimeBossRound(r) {
  return r >= 18 && (r - 15) % 3 === 0;
}

export function getTargetForRound(r) {
  if (r <= GAUNTLET_ROUNDS) return GAUNTLET_TARGETS[Math.max(0, r - 1)];
  let base = GAUNTLET_TARGETS[GAUNTLET_ROUNDS - 1];
  for (let k = GAUNTLET_ROUNDS + 1; k <= r; k++) {
    const court = Math.floor((k - (GAUNTLET_ROUNDS + 1)) / 3);
    base *= (1.24 + 0.08 * court + 0.015 * court * court);
  }
  return isOvertimeBossRound(r) ? Math.round(base * 1.25) : Math.round(base);
}

export const OT_BOSS_COUNTERS = [
  { id: 'dead_walls', name: 'DEAD WALLS', icon: '🚫', desc: 'Left wall & bouncy roof disabled this round.' },
  { id: 'swish_only', name: 'SWISH ONLY', icon: '🪡', desc: 'Rim-ins score 0 this round.' },
  { id: 'heavy_air',  name: 'HEAVY AIR',  icon: '🏋️', desc: 'Gravity +25% this round.' },
  { id: 'no_backboard', name: 'NO BACKBOARD', icon: '❌', desc: 'Backboard removed this round — pure rim shots only!' }
];

export const WORLD_W = 450;
export const WORLD_H = 800;
export const BALL_R = 17;
export const FLOOR_Y = 724;
export const CEILING_Y = 116;
export const RAINMAKER_Y = 160;
export const GRAVITY = 1550;

export const FIXED_DT = 1 / 240;
export const MAX_PULL_PX = 105;
export const DEAD_ZONE_PX = 13;
export const BEST_KEY = 'ss_gauntlet_v22_best';
export const BEST_SHOT_KEY = 'ss_gauntlet_best_shot';
export const MUTED_KEY = 'ss_gauntlet_muted';
export const PARTICLE_POOL_SIZE = 240;
export const TRAIL_LEN = 14;
