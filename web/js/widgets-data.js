/* =====================================================
 * 组件演示数据（PIXI 渲染与 DOM/APK 渲染共用）
 * 背包 / 横向列表 / 聊天框的占位内容，两条渲染管线保持一致。
 * ===================================================== */
const WIDGET_DEMO = {
  // 背包格子：名称 / 图标 / 品质色（灰绿蓝紫橙）
  bagNames: ['铁剑', '木盾', '药水', '宝石', '卷轴', '肉干', '钥匙', '金袋'],
  bagIcons: ['⚔️', '🛡️', '🧪', '💎', '📜', '🍖', '🔑', '💰'],
  bagQColor: ['#9aa1b5', '#58c26a', '#3f9bff', '#b06cff', '#ffa62e'],

  // 横向列表格子：名称 / 图标
  hlNames: ['战士', '法师', '射手', '刺客', '骑士', '牧师', '召唤', '游侠'],
  hlIcons: ['🗡️', '🔮', '🏹', '🗿', '🐴', '✨', '🐺', '🌿'],

  // 技能栏格子：图标 / 快捷键（冷却态由渲染按格子索引确定性推导，两条管线一致）
  skillIcons: ['🗡️', '🔥', '❄️', '⚡', '🛡️', '💫', '🏹', '☠️', '🌀', '💥', '🌿', '🔮'],
  skillKeys: ['1', '2', '3', '4', '5', '6', 'Q', 'W', 'E', 'R', 'T', 'Y'],

  // 流派天赋树：默认三派，每派三层天赋，后一层需要先解锁前置天赋
  talentBranches: [
    {
      id: 'sword', name: '攻击', color: '#ffb454',
      talents: [
        { id: 'sword1', name: '勇猛', icon: '⚔️', cost: 1, require: [], desc: '攻击力 +5' },
        { id: 'sword2', name: '破甲', icon: '🪓', cost: 1, require: ['sword1'], desc: '无视目标 10% 防御' },
        { id: 'sword3', name: '狂暴', icon: '💥', cost: 2, require: ['sword2'], desc: '暴击率 +15%' },
      ],
    },
    {
      id: 'body', name: '防御', color: '#58c26a',
      talents: [
        { id: 'body1', name: '铁壁', icon: '🛡️', cost: 1, require: [], desc: '防御力 +5' },
        { id: 'body2', name: '坚韧', icon: '❤️', cost: 1, require: ['body1'], desc: '生命上限 +50' },
        { id: 'body3', name: '不屈', icon: '💪', cost: 2, require: ['body2'], desc: '受到致命伤害时保留 1 点生命' },
      ],
    },
    {
      id: 'spirit', name: '治疗', color: '#6fb7ff',
      talents: [
        { id: 'spirit1', name: '回春术', icon: '🌿', cost: 1, require: [], desc: '治疗效果 +10%' },
        { id: 'spirit2', name: '愈合', icon: '💚', cost: 1, require: ['spirit1'], desc: '每秒恢复 1% 最大生命' },
        { id: 'spirit3', name: '生命之泉', icon: '✨', cost: 2, require: ['spirit2'], desc: '受到治疗时额外恢复 20% 生命' },
      ],
    },
  ],

  // 聊天框：常见频道固定色 + 演示消息（支持 BBCode 标记）
  chatColors: { '系统': '#ffd76a', '世界': '#ff9ad5', '队伍': '#6fb7ff', '公会': '#8fe08f', '提示': '#9ad0a0', '综合': '#d8dce6' },
  chatMsgs: [
    { ch: '系统', text: '沃玛教主已降临该地图，速去讨伐！' },
    { ch: '系统', text: '恭喜 [b][color=#ffd76a]小明[/color][/b] 获得 [color=#ff9ad5]屠龙宝刀[/color]！' },
    { ch: '队伍', text: '集合了，优先集火头目。' },
    { ch: '世界', text: '收各类装备材料，高价回收！' },
    { ch: '公会', text: '今晚八点公会战，准时集合。' },
    { ch: '提示', text: '你已进入可自由交战区域。' },
  ],
};

/* ================= 技能栏配置（IDE 预览与导出运行时共用） ================= */
const SKILLBAR_SLOT_COUNT = 5;
const SKILLBAR_DEFAULT_SKILLS = [
  { icon: '🗡️', cooldown: 3, script: '' },
  { icon: '🔥', cooldown: 4, script: '' },
  { icon: '❄️', cooldown: 5, script: '' },
  { icon: '⚡', cooldown: 6, script: '' },
  { icon: '🛡️', cooldown: 8, script: '' },
];

/** 解析固定 5 个技能槽；兼容旧数据：字符串技能 ID 读取技能管理里的图标/冷却 */
function resolveSkillbarSlots(p, projectSkills) {
  const raw = p && Array.isArray(p.skills) ? p.skills : [];
  const list = projectSkills || [];
  return SKILLBAR_DEFAULT_SKILLS.map((def, i) => {
    const it = raw[i];
    let icon = def.icon, cooldown = def.cooldown, script = '';
    if (it && typeof it === 'object') {
      if (it.icon) icon = it.icon;
      if (it.cooldown != null && it.cooldown !== '') cooldown = +it.cooldown;
      if (it.script) script = it.script;
    } else if (typeof it === 'string' && it) {
      const sk = list.find(s => s.id === it);
      if (sk) {
        if (sk.icon) icon = sk.icon;
        if (sk.cooldown != null && sk.cooldown !== '') cooldown = +sk.cooldown;
        if (sk.script) script = sk.script;
      }
    }
    if (!isFinite(cooldown) || cooldown < 0) cooldown = 0;
    return { icon, cooldown, script };
  });
}
