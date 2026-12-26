/* =========================================================================
 * TIER 0 LEAF MODULE — Pure static data tables & physics constants
 * ZERO imports from other project modules.
 * ========================================================================= */

export const BASE_BALLS = {
  standard: { id: 'standard', name: 'Standard',   icon: '🏀', color: '#F26A1B', desc: 'Balanced throw. +3 bonus on clean Swish.' },
  heavy:    { id: 'heavy',    name: 'Iron Ball',  icon: '⚙️', color: '#64748B', desc: 'Heavy throw. +4 on every make; ignores wind & smashes obstacles.' },
  super:    { id: 'super',    name: 'Superball',  icon: '🟣', color: '#D946EF', desc: 'Ultra bouncy. +1x multiplier for every bounce.' },
  ghost:    { id: 'ghost',    name: 'Ghost Ball', icon: '👻', color: '#A78BFA', desc: 'Phases through obstacles & back of board; +1x per object phased.' },
  ring:     { id: 'ring',     name: 'Ring Ball',  icon: '🌟', color: '#FACC15', desc: 'Drops a x2 Ring at its peak for your next shots.' },
  dart:     { id: 'dart',     name: 'Dart Ball',  icon: '⚡', color: '#06B6D4', desc: 'Low-gravity laser throw. Fast, ignores wind, threads tight lanes.' }
};

export const BALL_UPGRADES = {
  split:    { id: 'split',    name: 'Split',    superName: 'Triple Split',  icon: '💠', color: '#38BDF8', verb: 'now splits in 2 at peak.',            superDesc: 'Splits into 3 balls right at peak!' },
  magnet:   { id: 'magnet',   name: 'Magnet',   superName: 'Strong Magnet', icon: '🧲', color: '#FDE047', verb: 'now curves into the rim on drop.',    superDesc: 'Wider pull radius + stronger rim settle!' },
  solar:    { id: 'solar',    name: 'Solar',    superName: 'Supernova',     icon: '☀️', color: '#FBBF24', verb: 'is worth x2 if it never hits floor.', superDesc: 'Worth x3 if it never hits the floor!' },
  giant:    { id: 'giant',    name: 'Giant',    superName: 'Titan',         icon: '☄️', color: '#F43F5E', verb: 'is huge and smashes glass & blockers.', superDesc: '1.5x size, shatters 2 bumpers + heavy net whip!' },
  backspin: { id: 'backspin', name: 'Backspin', superName: 'Pro Spin',      icon: '🌀', color: '#34D399', verb: 'grips backboard & rim inward + x1.5 on bank/rim makes.', superDesc: 'Heavy inward grip + x2.5 on bank/rim makes!' }
};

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
      'Unlocks Left Wall bounce + x1.5.',
      'Left-wall hit turns ball Ghost + x2.',
      'Ghost + x2.5 + super-bouncy left wall (0.95).'
    ]
  },
  {
    id: 'alley_oop',
    name: 'Alley-Oop',
    icon: '🤸',
    levels: [
      'Whole floor is a spring pad; floor bounces keep Solar & grant x2.',
      'x2.5 + higher floor launch.',
      'x3.5 + floor bounce arcs toward rim.'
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
    icon: '⚡',
    levels: [
      '+2 spaced bumpers; +4 pts & +0.5x per bounce.',
      '+6 pts & +0.75x per bounce.',
      '+3 bumpers; +8 pts & +1x per bounce.'
    ]
  },
  {
    id: 'bank_shot_pro',
    name: 'Bank Shot Pro',
    icon: '🪟',
    levels: [
      'Backboard banks count as Swishes + x2.',
      'x2.5 + softer forgiving backboard.',
      'x3 + bank makes spawn x2 Ring.'
    ]
  },
  {
    id: 'roof_shot',
    name: 'Roof Shot',
    icon: '🌈',
    levels: [
      'Permanent Bouncy Ceiling; roof banks x2.',
      'x2.5 + ceiling speed boost toward rim.',
      'x3.5 + roof hit turns ball into blocker/glass smasher.'
    ]
  },
  {
    id: 'ring_master',
    name: 'Ring Master',
    icon: '🔔',
    levels: [
      'Swishes spawn x2 Ring; all Rings x2.5.',
      '+1 starting Ring per round; Rings x3.',
      '+1 Ring; Rings x4 & stay active for Split shots.'
    ]
  },
  {
    id: 'overkill_bank',
    name: 'Overkill Bank',
    icon: '🏦',
    levels: [
      'Carry excess pts (40% cap) + first make next round gets +0.5x.',
      '60% cap + 10% interest + first make next round gets +1x.',
      '75% cap + 25% interest + unused balls add +0.5x to next round\'s first make.'
    ]
  },
  {
    id: 'gravity_slam',
    name: 'Gravity Slam',
    icon: '⬇️',
    levels: [
      'Tap mid-air to slam down; slammed makes x2 with wider rim forgiveness.',
      'x2.5 + slams smash glass & blockers.',
      'x3.5 + slam nudges airborne balls toward rim.'
    ]
  },
  {
    id: 'warp_master',
    name: 'Warp Master',
    icon: '🌀',
    levels: [
      'Spawns a linked Portal Pair every court; portal makes x2.',
      'x3 + portal exit gently curves your arc toward the hoop.',
      'x4 + portal exit phases blockers/bumpers & shatters glass cleanly.'
    ]
  },
  {
    id: 'wrecking_crew',
    name: 'Wrecking Crew',
    icon: '💥',
    levels: [
      'Spawns 2 Glass Panes; +5 pts & +1x per obstacle smashed.',
      '+8 pts & +1.5x per smash; all balls shatter Glass at full speed.',
      'Spawns 3 Glass Panes; all balls smash Glass, Blockers & Bumpers.'
    ]
  }
];

export const CORE_PERKS = [
  { id: 'long_sight',    maxStacks: 1, incompatibleWith: ['short_aim'], gold: true,  name: 'Long Sight',    icon: '🔭', desc: 'Projects aiming line past the peak.' },
  { id: 'soft_rim',      maxStacks: 2, incompatibleWith: [],            gold: false, name: 'Soft Rim',      icon: '🧲', desc: 'Softer rim bounces that settle and roll in easier.' },
  { id: 'extra_ball',    maxStacks: 3, incompatibleWith: [],            gold: false, name: 'Extra Ball',    icon: '🧺', desc: '+1 Ball in your rack every round.' },
  { id: 'clutch_closer', maxStacks: 1, incompatibleWith: [],            gold: false, name: 'Clutch Closer', icon: '⏱️', desc: 'Last ball in your rack is worth x2.5.' },
  { id: 'quick_fire',    maxStacks: 1, incompatibleWith: [],            gold: true,  name: 'Quick Fire',    icon: '🔥', desc: 'On Fire (x2) triggers after 2 Swishes instead of 3.' },
  { id: 'heavy_hitter',  maxStacks: 1, incompatibleWith: [],            gold: false, name: 'Heavy Hitter',  icon: '🔨', desc: 'Smash & Shatter bonuses +6; Iron & Giant throw +10% harder.' },
  { id: 'second_wind',   maxStacks: 1, incompatibleWith: [],            gold: true,  name: 'Second Wind',   icon: '💨', desc: 'Once per court, missing your final ball spawns 1 Hail Mary ball.' },
  { id: 'hot_hand',      maxStacks: 1, incompatibleWith: [],            gold: false, name: 'Hot Hand',      icon: '🔥', desc: 'Consecutive makes (2+) stack +3 base pts per shot until a miss.' }
];

export const RISK_REWARD_PERKS = [
  { id: 'short_aim',     maxStacks: 1, incompatibleWith: ['long_sight'], name: 'Short Sight',         icon: '🎯', plus: '+ All shots worth x2',          minus: '- Shorter aim line (65%)' },
  { id: 'tiny_rim',      maxStacks: 1, incompatibleWith: [],             name: 'Tiny Rim, Big Swish', icon: '💎', plus: '+ Swishes worth x3',            minus: '- Rim is 15% narrower' },
  { id: 'swish_only',    maxStacks: 1, incompatibleWith: [],             name: 'Swish or Nothing',    icon: '🩸', plus: '+ Swishes refund ball',         minus: '- Rim-ins score 0' },
  { id: 'wind_run',      maxStacks: 1, incompatibleWith: [],             name: 'Wind Runner',         icon: '🌪️', plus: '+ 2 extra balls every round',   minus: '- Strong wind always blows' },
  { id: 'floor_is_lava', maxStacks: 1, incompatibleWith: [],             name: 'Floor is Lava',       icon: '🌋', plus: '+ No-bounce air makes worth x2', minus: '- Floor touch ends ball instantly' }
];

export const TEMP_BOOSTS = [
  { id: 'power_shot',   rounds: 3, name: 'Power Shot',   icon: '🚀', desc: '1.35x shot power with electric release!' },
  { id: 'solar_rack',   rounds: 3, name: 'Solar Rack',   icon: '☀️', desc: 'Every ball in your rack gains Solar (x2 without floor touch).' },
  { id: 'loaded_rack',  rounds: 2, name: 'Loaded Rack',  icon: '🎒', desc: '+3 temporary balls added to your rack.' },
  { id: 'mega_rim',     rounds: 3, name: 'Mega Rim',     icon: '⭕', desc: 'Rim grows +25% wider.' },
  { id: 'bouncy_roof',  rounds: 3, name: 'Bouncy Roof',  icon: '🌈', desc: 'Adds a Bouncy Ceiling strip to the court.' },
  { id: 'double_fever', rounds: 2, name: 'Double Fever', icon: '✨', desc: 'All points x2 for the next 2 rounds!' },
  { id: 'ghost_rack',   rounds: 2, name: 'Ghost Rack',   icon: '👻', desc: 'Every ball in your rack phases through obstacles for 2 rounds.' },
  { id: 'split_fever',  rounds: 2, name: 'Split Fever',  icon: '💠', desc: 'Every ball Splits at peak (Split balls Triple Split!) for 2 rounds.' }
];

export const ALL_PERKS = [...CORE_PERKS, ...RISK_REWARD_PERKS];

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

export const GAUNTLET_TARGETS = [10, 14, 19, 24, 31, 40, 50, 62, 76, 94, 115, 140, 170, 205, 250];

export function getCourtPosition(r) {
  return ((Math.max(1, r) - 1) % 3) + 1;
}

export function isOvertimeBossRound(r) {
  return r >= 18 && (r - 15) % 3 === 0;
}

export function getTargetForRound(r) {
  if (r <= GAUNTLET_ROUNDS) return GAUNTLET_TARGETS[Math.max(0, r - 1)];
  const base = Math.round(250 * Math.pow(1.26, r - GAUNTLET_ROUNDS));
  return isOvertimeBossRound(r) ? Math.round(base * 1.25) : base;
}

export const OT_BOSS_COUNTERS = [
  { id: 'dead_walls', name: 'DEAD WALLS', icon: '🚫', desc: 'Left wall & bouncy roof disabled this round.' },
  { id: 'swish_only', name: 'SWISH ONLY', icon: '🎯', desc: 'Rim-ins score 0 this round.' },
  { id: 'heavy_air',  name: 'HEAVY AIR',  icon: '⚓', desc: 'Gravity +25% this round.' },
  { id: 'no_rings',   name: 'NO RINGS',   icon: '⭕', desc: 'Bonus & spawned rings disabled this round.' }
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
