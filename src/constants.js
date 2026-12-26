/* =========================================================================
 * TIER 0 LEAF MODULE — Pure static data tables & physics constants
 * ZERO imports from other project modules.
 * ========================================================================= */

export const BASE_BALLS = {
  standard: { id: 'standard', name: 'Standard',   icon: '🏀', color: '#F26A1B', desc: 'Balanced throw. +2 bonus on clean Swish.' },
  heavy:    { id: 'heavy',    name: 'Iron Ball',  icon: '⚙️', color: '#64748B', desc: 'Heavy throw. Ignores wind, smashes blockers & 1 bumper.' },
  super:    { id: 'super',    name: 'Superball',  icon: '🟣', color: '#D946EF', desc: 'Ultra bouncy. +1x multiplier for every bounce.' },
  ghost:    { id: 'ghost',    name: 'Ghost Ball', icon: '👻', color: '#A78BFA', desc: 'Phases through blockers, bumpers, glass & back of board.' },
  ring:     { id: 'ring',     name: 'Ring Ball',  icon: '🌟', color: '#FACC15', desc: 'Drops a x2 Ring at its peak for your next shots.' }
};

export const BALL_UPGRADES = {
  split:  { id: 'split',  name: 'Split',  superName: 'Triple Split',  icon: '💠', color: '#38BDF8', verb: 'now splits in 2 at peak.',           superDesc: 'Splits into 3 balls right at peak!' },
  magnet: { id: 'magnet', name: 'Magnet', superName: 'Strong Magnet', icon: '🧲', color: '#FDE047', verb: 'now curves into the rim on drop.',   superDesc: 'Wider pull radius + stronger rim settle!' },
  fire:   { id: 'fire',   name: 'Fire',   superName: 'Blue Flame',    icon: '🔥', color: '#FB923C', verb: 'is worth x2 if it never hits floor.', superDesc: 'Worth x3 if it never hits the floor!' },
  giant:  { id: 'giant',  name: 'Giant',  superName: 'Titan',         icon: '☄️', color: '#F43F5E', verb: 'is huge and smashes glass & blockers.', superDesc: '1.5x size, shatters 2 bumpers + heavy net whip!' }
};

export const CORE_PERKS = [
  { id: 'long_sight',      maxStacks: 1, incompatibleWith: ['short_aim'], gold: true,  name: 'Long Sight',      icon: '🔭', desc: 'Doubles your aiming line length.' },
  { id: 'carry_over',      maxStacks: 1, incompatibleWith: [],            gold: true,  name: 'Carry Over',      icon: '🏦', desc: 'Extra points carry over (up to 50% of next goal).' },
  { id: 'left_wall_ghost', maxStacks: 1, incompatibleWith: [],            gold: true,  name: 'Left-Wall Ghost', icon: '👻', desc: 'Left-wall bounce turns ball Ghost + x3.' },
  { id: 'glass_bank',      maxStacks: 1, incompatibleWith: [],            gold: false, name: 'Glass Bank',      icon: '🪟', desc: 'Backboard bank shots count as Swishes.' },
  { id: 'bouncy_floor',    maxStacks: 1, incompatibleWith: [],            gold: true,  name: 'Bouncy Floor',    icon: '🤸', desc: 'The whole floor becomes a trampoline.' },
  { id: 'pinball_pro',     maxStacks: 2, incompatibleWith: [],            gold: false, name: 'Pinball Pro',     icon: '⚡', desc: '+2 Bumpers on every court. +4 pts per bounce.' },
  { id: 'high_arc_refund', maxStacks: 1, incompatibleWith: [],            gold: false, name: 'High Arc Refund', icon: '🌧️', desc: 'Swish above the gold line refunds your ball.' },
  { id: 'tap_to_drop',     maxStacks: 1, incompatibleWith: [],            gold: false, name: 'Tap to Drop',     icon: '⬇️', desc: 'Tap mid-air to slam the ball straight down.' },
  { id: 'swish_ring',      maxStacks: 1, incompatibleWith: [],            gold: true,  name: 'Swish Ring',      icon: '🔔', desc: 'Every Swish spawns a x2 Ring near the hoop.' },
  { id: 'soft_rim',        maxStacks: 2, incompatibleWith: [],            gold: false, name: 'Soft Rim',        icon: '🧲', desc: 'Softer rim bounces that roll in easier.' },
  { id: 'extra_ball',      maxStacks: 3, incompatibleWith: [],            gold: false, name: 'Extra Ball',      icon: '🧺', desc: '+1 Ball in your rack every round.' }
];

export const RISK_REWARD_PERKS = [
  { id: 'short_aim',  maxStacks: 1, incompatibleWith: ['long_sight'], name: 'Short Sight',         icon: '🎯', plus: '+ All shots worth x2',   minus: '- Aim line stops halfway' },
  { id: 'tiny_rim',   maxStacks: 1, incompatibleWith: [],             name: 'Tiny Rim, Big Swish', icon: '💎', plus: '+ Swishes worth x3',     minus: '- Rim is 15% narrower' },
  { id: 'swish_only', maxStacks: 1, incompatibleWith: [],             name: 'Swish or Nothing',    icon: '🩸', plus: '+ Swishes refund ball',  minus: '- Rim-ins score 0' },
  { id: 'wind_run',   maxStacks: 1, incompatibleWith: [],             name: 'Wind Runner',         icon: '🌪️', plus: '+ +2 Balls every round', minus: '- Strong wind always blows' }
];

export const TEMP_BOOSTS = [
  { id: 'power_shot',   rounds: 3, name: 'Power Shot',   icon: '🚀', desc: '1.5x shot power with electric release!' },
  { id: 'hot_rack',     rounds: 3, name: 'Hot Rack',     icon: '🔥', desc: 'Every ball in your rack catches Fire (x2).' },
  { id: 'loaded_rack',  rounds: 2, name: 'Loaded Rack',  icon: '🎒', desc: '+3 temporary balls added to your rack.' },
  { id: 'mega_rim',     rounds: 3, name: 'Mega Rim',     icon: '⭕', desc: 'Rim grows +25% wider.' },
  { id: 'bouncy_roof',  rounds: 3, name: 'Bouncy Roof',  icon: '🌈', desc: 'Adds a Bouncy Ceiling strip to the court.' },
  { id: 'double_fever', rounds: 2, name: 'Double Fever', icon: '✨', desc: 'All points x2 for the next 2 rounds!' }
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
  { id: 'tokyo',    name: 'Rainy Tokyo Alley',    sky: ['#060D1A', '#0D1B2E', '#142B42', '#1C3B57'], floor: ['#0B1522', '#050A12'], accent: '#F472B6', banner: 'linear-gradient(135deg,#0D1B2E,#BE185D)' }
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

export const WORLD_W = 450;
export const WORLD_H = 800;
export const BALL_R = 17;
export const FLOOR_Y = 724;
export const CEILING_Y = 92;
export const RAINMAKER_Y = 140;
export const GRAVITY = 1550;

export const FIXED_DT = 1 / 240;
export const MAX_PULL_PX = 150;
export const DEAD_ZONE_PX = 18;
export const BEST_KEY = 'ss_gauntlet_v22_best';
export const PARTICLE_POOL_SIZE = 240;
export const TRAIL_LEN = 14;
