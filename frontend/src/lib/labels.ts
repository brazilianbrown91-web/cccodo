import type { Action, Category, CommandStatus, ControlMethod, DeviceStatus, Plan, Role } from "./types";

export const STATUS_LABEL: Record<DeviceStatus, string> = {
  online: "متصل",
  offline: "غير متصل",
  warning: "تحذير",
  unknown: "غير معروف",
};

export const CATEGORY_LABEL: Record<Category, string> = {
  computer: "أجهزة كمبيوتر",
  server: "خوادم",
  printer: "طابعات",
  router: "راوترات",
  switch: "سويتشات",
  ap: "نقاط وصول",
  sbc: "Raspberry / Orange Pi",
  iot: "أجهزة IoT",
  camera: "كاميرات",
  other: "أخرى",
};

export const METHOD_LABEL: Record<ControlMethod, string> = {
  none: "مراقبة فقط",
  ssh: "SSH",
  snmp: "SNMP",
  wol: "Wake-on-LAN",
  webhook: "مقبس ذكي (Webhook)",
};

export const METHOD_HINT: Record<ControlMethod, string> = {
  none: "يُراقب الاتصال فقط، دون أوامر تحكم.",
  ssh: "إعادة التشغيل والإيقاف عبر SSH. بيانات الدخول تبقى في config.json على الوكيل المحلي.",
  snmp: "أوامر SNMP SET، مناسبة للسويتشات ووحدات توزيع الطاقة (PDU).",
  wol: "تشغيل الجهاز عن بُعد عبر حزمة Magic Packet إلى عنوان MAC.",
  webhook: "مقبس أو مرحّل ذكي (Shelly، Tasmota…) لفصل الطاقة وإعادتها.",
};

export const ACTION_LABEL: Record<Action, string> = {
  reboot: "إعادة تشغيل",
  shutdown: "إيقاف تشغيل",
  power_cycle: "إعادة ضبط الطاقة",
  wol: "تشغيل عبر Wake-on-LAN",
};

export const ACTION_METHODS: Record<Action, ControlMethod[]> = {
  reboot: ["ssh", "snmp", "webhook"],
  shutdown: ["ssh", "snmp", "webhook"],
  power_cycle: ["webhook", "snmp"],
  wol: ["none", "ssh", "snmp", "wol", "webhook"],
};

export const COMMAND_STATUS_LABEL: Record<CommandStatus, string> = {
  pending: "في الانتظار",
  sent: "أُرسل للوكيل",
  running: "قيد التنفيذ",
  success: "تم بنجاح",
  failed: "فشل",
  expired: "انتهت المهلة",
};

export const ROLE_LABEL: Record<Role, string> = {
  superadmin: "مالك المنصة",
  owner: "مالك الحساب",
  admin: "مدير",
  operator: "مشغّل",
  viewer: "مشاهد",
};

export const ROLE_HINT: Record<Exclude<Role, "superadmin">, string> = {
  owner: "كل الصلاحيات بما فيها مفتاح الوكيل والمستخدمين",
  admin: "إدارة الأجهزة والفروع والتنبيهات",
  operator: "تنفيذ الأوامر عن بُعد والاطلاع",
  viewer: "اطلاع فقط",
};

export const PLAN_INFO: Record<Plan, { name: string; limit: number | null; price: number }> = {
  basic: { name: "الأساسية", limit: 15, price: 19 },
  pro: { name: "الاحترافية", limit: 50, price: 49 },
  enterprise: { name: "المؤسسات", limit: null, price: 149 },
};

export const TENANT_STATUS_LABEL = { trial: "تجريبي", active: "نشط", suspended: "موقوف" } as const;

export const AUDIT_ACTION_LABEL: Record<string, string> = {
  login: "تسجيل دخول",
  company_registered: "تسجيل شركة جديدة",
  company_updated: "تحديث بيانات الشركة",
  device_discovered: "اكتشاف جهاز جديد",
  device_registered: "تسجيل جهاز",
  device_updated: "تعديل جهاز",
  device_ignored: "تجاهل جهاز",
  device_unregistered: "إلغاء تسجيل جهاز",
  device_deleted: "حذف جهاز",
  device_online: "عودة جهاز للاتصال",
  device_offline: "انقطاع جهاز",
  ip_changed: "تغيّر عنوان IP",
  command_reboot: "طلب إعادة تشغيل",
  command_shutdown: "طلب إيقاف تشغيل",
  command_power_cycle: "طلب إعادة ضبط الطاقة",
  command_wol: "طلب تشغيل عبر WoL",
  command_success: "نجاح أمر",
  command_failed: "فشل أمر",
  command_expired: "انتهاء مهلة أمر",
  command_cancelled: "إلغاء أمر",
  agent_online: "اتصال الوكيل المحلي",
  agent_offline: "انقطاع الوكيل المحلي",
  api_key_regenerated: "تجديد مفتاح API",
  branch_created: "إضافة فرع",
  branch_updated: "تعديل فرع",
  branch_deleted: "حذف فرع",
  user_created: "إضافة مستخدم",
  user_updated: "تعديل مستخدم",
  user_deleted: "حذف مستخدم",
  channel_created: "إضافة قناة إشعارات",
  channel_updated: "تعديل قناة إشعارات",
  channel_deleted: "حذف قناة إشعارات",
  alert_acknowledged: "تأكيد الاطلاع على تنبيه",
  subscription_updated: "تعديل الاشتراك",
  tenant_deleted: "حذف شركة",
};

export const AUDIT_CATEGORY_LABEL: Record<string, string> = {
  auth: "الدخول",
  user: "المستخدمون والإعدادات",
  device: "الأجهزة",
  command: "الأوامر",
  agent: "الوكيل المحلي",
  admin: "إدارة المنصة",
  system: "النظام",
};

export const ALERT_EVENT_LABEL: Record<string, string> = {
  device_offline: "انقطاع جهاز",
  device_online: "عودة جهاز للاتصال",
  agent_offline: "انقطاع الوكيل المحلي",
  agent_online: "عودة الوكيل المحلي",
  command_failed: "فشل أمر تحكم",
};
