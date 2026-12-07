'use client'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Users,
  Plus,
  Pencil,
  Trash2,
  X,
  ToggleLeft,
  ToggleRight,
  Key,
  Shield,
  Search,
  ChevronDown,
  Loader2,
  Save,
  Check,
  ChevronRight,
  UserCircle,
  QrCode,
  Smartphone,
  Download,
  MessageCircle,
  Send,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import { QRCodeSVG } from 'qrcode.react'
import { useState, useEffect, useCallback } from 'react'
import { useShareOrigin } from '@/components/offline/useShareOrigin'
import { AnimatedList, AnimatedItem } from '@/components/ui/AnimatedList'
import { useLanguage } from '@/lib/i18n/LanguageContext'
import { isModuleEnabled, MODULES } from '@/lib/modules'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

// Staff + role mutations go through guarded API routes (server-side
// `settings.users` permission check) — a client Supabase write here would let any
// staff session edit roles/PINs directly.
async function api<T = unknown>(path: string, method: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json?.error ?? 'Request failed')
  return json as T
}

// ─── Staff types ────────────────────────────────────────────
type Role = 'owner' | 'manager' | 'cashier' | 'waiter' | 'chef'
type Status = 'active' | 'inactive'
interface StaffUser {
  id: string
  name: string
  email: string
  phone: string
  role: Role
  pin: string
  color: string
  status: Status
}

const ROLES: { value: Role; label: string; color: string; bg: string; gradColor: string; permissions: string[] }[] = [
  {
    value: 'owner',
    label: 'خاوەن - Owner - المالك',
    color: 'text-violet-400',
    bg: 'bg-violet-500/15 border-violet-500/25',
    gradColor: 'from-violet-500 to-purple-600',
    permissions: ['Full access to all features', 'Manage staff & roles', 'View all reports', 'Change settings'],
  },
  {
    value: 'manager',
    label: 'بەڕێوەبەر - Manager - المدير',
    color: 'text-indigo-400',
    bg: 'bg-indigo-500/15 border-indigo-500/25',
    gradColor: 'from-indigo-500 to-blue-600',
    permissions: ['Manage orders', 'Manage menu', 'View reports', 'Manage tables', 'Apply discounts'],
  },
  {
    value: 'cashier',
    label: 'کاشێر - Cashier - أمين الصندوق',
    color: 'text-amber-400',
    bg: 'bg-amber-500/15 border-amber-500/25',
    gradColor: 'from-emerald-500 to-teal-600',
    permissions: ['Process orders', 'Accept payments', 'Apply discounts', 'View daily report'],
  },
  {
    value: 'waiter',
    label: 'گارسۆن - Waiter - النادل',
    color: 'text-emerald-400',
    bg: 'bg-emerald-500/15 border-emerald-500/25',
    gradColor: 'from-amber-500 to-orange-500',
    permissions: ['Create orders', 'Manage tables', 'Send to kitchen'],
  },
  {
    value: 'chef',
    label: 'چێشتلێنەر - Chef - الطاهي',
    color: 'text-rose-400',
    bg: 'bg-rose-500/15 border-rose-500/25',
    gradColor: 'from-rose-500 to-pink-600',
    permissions: ['View kitchen orders', 'Update order status'],
  },
]
const ROLE_COLORS: Record<Role, string> = {
  owner: 'from-violet-500 to-purple-600',
  manager: 'from-indigo-500 to-blue-600',
  cashier: 'from-emerald-500 to-teal-600',
  waiter: 'from-amber-500 to-orange-500',
  chef: 'from-rose-500 to-pink-600',
}
const EMPTY_STAFF: Omit<StaffUser, 'id'> = {
  name: '',
  email: '',
  phone: '',
  role: 'waiter',
  pin: '',
  color: ROLE_COLORS.waiter,
  status: 'active',
}
function roleConfig(role: Role) {
  return ROLES.find(r => r.value === role)!
}

// ─── Roles/Permissions types ─────────────────────────────────
interface PermNode {
  key: string
  label: string
  children?: PermNode[]
}
type Permissions = Record<string, boolean>
interface RoleRecord {
  id: string
  name: string
  permissions: Permissions
  created_at: string
}
interface StaffMember {
  id: string
  name: string
  email: string
  role: string
  role_id: string | null
}

const PERMISSION_TREE: PermNode[] = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    children: [
      { key: 'dashboard.access', label: 'Access Dashboard Page' },
      {
        key: 'dashboard.header_buttons',
        label: 'Header Buttons',
        children: [
          { key: 'dashboard.btn_reports', label: 'Reports ($)' },
          { key: 'dashboard.btn_close_day', label: 'Close Day & Backup' },
          { key: 'dashboard.btn_audit_log', label: 'Audit Log' },
          { key: 'dashboard.btn_staff', label: 'Staff' },
          { key: 'dashboard.btn_waiter', label: 'Waiter Calls' },
          { key: 'dashboard.btn_kds', label: 'KDS' },
          { key: 'dashboard.cfd', label: 'CFD Display' },
          { key: 'dashboard.btn_guests', label: 'Guests' },
          { key: 'dashboard.btn_language', label: 'Language' },
          { key: 'dashboard.btn_inventory_bell', label: 'Notification Bell' },
          { key: 'dashboard.btn_print_queue', label: 'Print Queue' },
          { key: 'dashboard.activity_toast', label: 'Activity Toast Popups' },
        ],
      },
      {
        key: 'dashboard.nav_buttons',
        label: 'Bottom Navigation',
        children: [
          { key: 'dashboard.btn_new_order', label: 'New Order' },
          { key: 'dashboard.btn_qr_orders', label: 'QR Orders' },
          { key: 'dashboard.btn_delivery', label: 'Delivery' },
          { key: 'dashboard.btn_takeout', label: 'Takeout' },
          { key: 'dashboard.btn_settings', label: 'Settings' },
        ],
      },
      {
        key: 'dashboard.page_access',
        label: 'Page Access',
        children: [
          { key: 'dine_in', label: 'Dashboard (Dine In)' },
          { key: 'delivery', label: 'Delivery Orders' },
          { key: 'takeout', label: 'QR / Takeout Orders' },
          { key: 'kds', label: 'KDS Monitor' },
          { key: 'guests', label: 'Guests' },
          { key: 'cfd', label: 'CFD Display' },
          { key: 'driver_screen', label: 'Driver Screen' },
        ],
      },
    ],
  },
  {
    key: 'dashboard.order_screen',
    label: 'Order Screen Buttons',
    children: [
      { key: 'dashboard.order.guest_edit', label: 'Edit Guest Count' },
      { key: 'dashboard.order.send_kitchen', label: 'Send to Kitchen' },
      { key: 'dashboard.pay', label: 'Pay' },
      { key: 'dashboard.cfd_order', label: 'CFD (Order Screen)' },
      { key: 'dashboard.void', label: 'Void Item' },
      { key: 'dashboard.item_discount', label: 'Item Discount' },
      { key: 'dashboard.transfer', label: 'Transfer Item' },
      { key: 'dashboard.price', label: 'Change Price' },
    ],
  },
  {
    key: 'payment_screen',
    label: 'Payment Screen Buttons',
    children: [
      { key: 'dashboard.surcharge', label: 'Surcharge' },
      { key: 'dashboard.gratuity', label: 'Gratuity' },
      { key: 'dashboard.discount', label: 'Discount' },
      { key: 'dashboard.note', label: 'Note' },
      { key: 'dashboard.split_bill', label: 'Split Bill' },
      { key: 'dashboard.pay_later', label: 'Pay Later' },
      { key: 'dashboard.receipt', label: 'Print Receipt' },
      { key: 'payment_screen.wa', label: 'WhatsApp (WA)' },
      { key: 'dashboard.drawer', label: 'Drawer' },
      { key: 'dashboard.member', label: 'Member' },
      { key: 'dashboard.customer', label: 'Customer' },
    ],
  },
  {
    key: 'manage_delivery',
    label: 'Manage Delivery',
    children: [
      { key: 'manage_delivery.departure', label: 'Departure / Finish Orders' },
      { key: 'manage_delivery.view_report', label: 'View Report' },
      { key: 'manage_delivery.be_driver', label: 'Be Delivery Man' },
    ],
  },
  {
    key: 'finance',
    label: 'Finance',
    children: [
      { key: 'finance.expense', label: 'Expense' },
      { key: 'finance.pay_later', label: 'Pay Later' },
      { key: 'finance.receipt', label: 'Receipt History' },
      { key: 'finance.sales', label: 'Sales Report' },
      { key: 'finance.report', label: 'Full Report' },
    ],
  },
  {
    key: 'menu',
    label: 'Menu Management',
    children: [
      { key: 'menu.table_group', label: 'Table Group' },
      { key: 'menu.table', label: 'Table' },
      { key: 'menu.category', label: 'Category' },
      { key: 'menu.item', label: 'Item' },
      { key: 'menu.modifier', label: 'Modifier' },
      { key: 'menu.kitchen_note', label: 'Kitchen Note' },
      { key: 'menu.void_reason', label: 'Void Reason' },
      { key: 'menu.event_offer', label: 'Event & Offer' },
      { key: 'menu.discount', label: 'Discount' },
      { key: 'menu.surcharge', label: 'Surcharge' },
      { key: 'menu.payment_method', label: 'Payment Method' },
      { key: 'menu.online_menu', label: 'Online Menu' },
      { key: 'menu.combo_discount', label: 'Combo Discount' },
      { key: 'menu.order_number', label: 'Order Number' },
      { key: 'menu.invoice_number', label: 'Invoice Number' },
    ],
  },
  {
    key: 'settings',
    label: 'Settings Access',
    children: [
      {
        key: 'settings.general',
        label: 'General',
        children: [
          { key: 'settings.restaurant_info', label: 'Restaurant Info' },
          { key: 'settings.preference', label: 'Preference' },
          { key: 'settings.device', label: 'Device' },
        ],
      },
      {
        key: 'settings.operations',
        label: 'Operations',
        children: [
          { key: 'settings.dine_in', label: 'Dine In' },
          { key: 'settings.delivery', label: 'Delivery' },
          { key: 'settings.takeout', label: 'Takeout' },
          { key: 'settings.bar', label: 'Coffee Bar' },
          { key: 'settings.reservation', label: 'Reservation' },
          { key: 'settings.kds_monitor', label: 'KDS Monitor' },
          { key: 'settings.inventory', label: 'Inventory' },
        ],
      },
      {
        key: 'settings.sg_finance',
        label: 'Finance',
        children: [{ key: 'settings.void_items', label: 'Void Items' }],
      },
      {
        key: 'settings.people',
        label: 'People',
        children: [
          { key: 'settings.audit_log', label: 'Audit Log' },
          { key: 'settings.users', label: 'Users' },
          { key: 'settings.member', label: 'Members' },
          { key: 'settings.customer', label: 'Customers' },
        ],
      },
      {
        key: 'settings.marketing',
        label: 'Marketing',
        children: [{ key: 'settings.whatsapp', label: 'WhatsApp' }],
      },
    ],
  },
]

// Kurdish + Arabic for each permission label. The role editor shows all three as
// "کوردی - English - عربي" (see triLabel). Keyed by node.key; any key missing
// here just shows the English label on its own.
const PERM_L10N: Record<string, { ku: string; ar: string }> = {
  dashboard: { ku: 'داشبۆرد', ar: 'لوحة التحكم' },
  'dashboard.access': { ku: 'دەستگەیشتن بە پەڕەی داشبۆرد', ar: 'الوصول إلى صفحة لوحة التحكم' },
  'dashboard.header_buttons': { ku: 'دوگمەکانی سەرەوە', ar: 'أزرار الرأس' },
  'dashboard.btn_reports': { ku: 'ڕاپۆرتەکان ($)', ar: 'التقارير ($)' },
  'dashboard.btn_close_day': { ku: 'داخستنی ڕۆژ و باکئەپ', ar: 'إغلاق اليوم والنسخ الاحتياطي' },
  'dashboard.btn_audit_log': { ku: 'لۆگی چاودێری', ar: 'سجل التدقيق' },
  'dashboard.btn_staff': { ku: 'ستاف', ar: 'الموظفون' },
  'dashboard.btn_waiter': { ku: 'بانگی گارسۆن', ar: 'نداءات النادل' },
  'dashboard.btn_kds': { ku: 'KDS', ar: 'KDS' },
  'dashboard.cfd': { ku: 'پیشاندەری CFD', ar: 'شاشة CFD' },
  'dashboard.btn_guests': { ku: 'میوانەکان', ar: 'الضيوف' },
  'dashboard.btn_language': { ku: 'زمان', ar: 'اللغة' },
  'dashboard.btn_inventory_bell': { ku: 'زەنگی ئاگادارکردنەوە', ar: 'جرس الإشعارات' },
  'dashboard.btn_print_queue': { ku: 'ڕیزی چاپکردن', ar: 'قائمة انتظار الطباعة' },
  'dashboard.activity_toast': { ku: 'پۆپەپی چالاکی', ar: 'إشعارات النشاط المنبثقة' },
  'dashboard.nav_buttons': { ku: 'ڕێنیشاندەری خوارەوە', ar: 'التنقل السفلي' },
  'dashboard.btn_new_order': { ku: 'داواکاری نوێ', ar: 'طلب جديد' },
  'dashboard.btn_qr_orders': { ku: 'داواکاری QR', ar: 'طلبات QR' },
  'dashboard.btn_delivery': { ku: 'گەیاندن', ar: 'التوصيل' },
  'dashboard.btn_takeout': { ku: 'دەرکردن', ar: 'السفري' },
  'dashboard.btn_settings': { ku: 'ڕێکخستنەکان', ar: 'الإعدادات' },
  'dashboard.page_access': { ku: 'دەستگەیشتن بە پەڕەکان', ar: 'الوصول إلى الصفحات' },
  dine_in: { ku: 'داشبۆرد (لەناوخۆ)', ar: 'لوحة التحكم (صالة)' },
  delivery: { ku: 'داواکاری گەیاندن', ar: 'طلبات التوصيل' },
  takeout: { ku: 'داواکاری QR / دەرکردن', ar: 'طلبات QR / السفري' },
  kds: { ku: 'مۆنیتەری KDS', ar: 'شاشة KDS' },
  guests: { ku: 'میوانەکان', ar: 'الضيوف' },
  cfd: { ku: 'پیشاندەری CFD', ar: 'شاشة CFD' },
  driver_screen: { ku: 'شاشەی شۆفێر', ar: 'شاشة السائق' },
  'dashboard.order_screen': { ku: 'دوگمەکانی شاشەی داواکاری', ar: 'أزرار شاشة الطلب' },
  'dashboard.order.guest_edit': { ku: 'دەستکاری ژمارەی میوان', ar: 'تعديل عدد الضيوف' },
  'dashboard.order.send_kitchen': { ku: 'ناردن بۆ چێشتخانە', ar: 'إرسال إلى المطبخ' },
  'dashboard.pay': { ku: 'پارەدان', ar: 'الدفع' },
  'dashboard.cfd_order': { ku: 'CFD (شاشەی داواکاری)', ar: 'CFD (شاشة الطلب)' },
  'dashboard.void': { ku: 'سڕینەوەی بەرهەم', ar: 'إلغاء الصنف' },
  'dashboard.item_discount': { ku: 'داشکاندنی بەرهەم', ar: 'خصم الصنف' },
  'dashboard.transfer': { ku: 'گواستنەوەی بەرهەم', ar: 'نقل الصنف' },
  'dashboard.price': { ku: 'گۆڕینی نرخ', ar: 'تغيير السعر' },
  payment_screen: { ku: 'دوگمەکانی شاشەی پارەدان', ar: 'أزرار شاشة الدفع' },
  'dashboard.surcharge': { ku: 'زیادکراو', ar: 'رسوم إضافية' },
  'dashboard.gratuity': { ku: 'بەخشین', ar: 'إكرامية' },
  'dashboard.discount': { ku: 'داشکاندن', ar: 'خصم' },
  'dashboard.note': { ku: 'تێبینی', ar: 'ملاحظة' },
  'dashboard.split_bill': { ku: 'دابەشکردنی پسوڵە', ar: 'تقسيم الفاتورة' },
  'dashboard.pay_later': { ku: 'دواتر پارەدان', ar: 'الدفع لاحقاً' },
  'dashboard.receipt': { ku: 'چاپی پسوڵە', ar: 'طباعة الإيصال' },
  'payment_screen.wa': { ku: 'واتساپ (WA)', ar: 'واتساب (WA)' },
  'dashboard.drawer': { ku: 'دراوەر', ar: 'الدرج' },
  'dashboard.member': { ku: 'ئەندام', ar: 'عضو' },
  'dashboard.customer': { ku: 'کڕیار', ar: 'عميل' },
  manage_delivery: { ku: 'بەڕێوەبردنی گەیاندن', ar: 'إدارة التوصيل' },
  'manage_delivery.departure': { ku: 'ڕۆیشتن / تەواوکردنی داواکاری', ar: 'المغادرة / إنهاء الطلبات' },
  'manage_delivery.view_report': { ku: 'بینینی ڕاپۆرت', ar: 'عرض التقرير' },
  'manage_delivery.be_driver': { ku: 'بوون بە گەیەنەر', ar: 'العمل كموصّل' },
  finance: { ku: 'دارایی', ar: 'المالية' },
  'finance.expense': { ku: 'خەرجی', ar: 'المصروفات' },
  'finance.pay_later': { ku: 'دواتر پارەدان', ar: 'الدفع لاحقاً' },
  'finance.receipt': { ku: 'مێژووی پسوڵە', ar: 'سجل الإيصالات' },
  'finance.sales': { ku: 'ڕاپۆرتی فرۆشتن', ar: 'تقرير المبيعات' },
  'finance.report': { ku: 'ڕاپۆرتی تەواو', ar: 'التقرير الكامل' },
  menu: { ku: 'بەڕێوەبردنی مێنیو', ar: 'إدارة القائمة' },
  'menu.table_group': { ku: 'گروپی مێز', ar: 'مجموعة الطاولات' },
  'menu.table': { ku: 'مێز', ar: 'طاولة' },
  'menu.category': { ku: 'پۆل', ar: 'الفئة' },
  'menu.item': { ku: 'بەرهەم', ar: 'الصنف' },
  'menu.modifier': { ku: 'گۆڕەر', ar: 'المُعدِّل' },
  'menu.kitchen_note': { ku: 'تێبینی چێشتخانە', ar: 'ملاحظة المطبخ' },
  'menu.void_reason': { ku: 'هۆکاری سڕینەوە', ar: 'سبب الإلغاء' },
  'menu.event_offer': { ku: 'ڕووداو و پێشکەش', ar: 'الحدث والعرض' },
  'menu.discount': { ku: 'داشکاندن', ar: 'خصم' },
  'menu.surcharge': { ku: 'زیادکراو', ar: 'رسوم إضافية' },
  'menu.payment_method': { ku: 'شێوازی پارەدان', ar: 'طريقة الدفع' },
  'menu.online_menu': { ku: 'مێنیوی ئۆنلاین', ar: 'القائمة أونلاين' },
  'menu.combo_discount': { ku: 'داشکاندنی کۆمبۆ', ar: 'خصم الكومبو' },
  'menu.order_number': { ku: 'ژمارەی داواکاری', ar: 'رقم الطلب' },
  'menu.invoice_number': { ku: 'ژمارەی پسوڵە', ar: 'رقم الفاتورة' },
  settings: { ku: 'دەستگەیشتن بە ڕێکخستنەکان', ar: 'الوصول إلى الإعدادات' },
  'settings.general': { ku: 'گشتی', ar: 'عام' },
  'settings.restaurant_info': { ku: 'زانیاری ڕێستۆرانت', ar: 'معلومات المطعم' },
  'settings.preference': { ku: 'پەسەندکراوەکان', ar: 'التفضيلات' },
  'settings.device': { ku: 'ئامێر', ar: 'الجهاز' },
  'settings.operations': { ku: 'کردارەکان', ar: 'العمليات' },
  'settings.dine_in': { ku: 'لەناوخۆ', ar: 'صالة الطعام' },
  'settings.delivery': { ku: 'گەیاندن', ar: 'التوصيل' },
  'settings.takeout': { ku: 'دەرکردن', ar: 'السفري' },
  'settings.bar': { ku: 'کافێ بار', ar: 'بار القهوة' },
  'settings.reservation': { ku: 'جێگیرکردن', ar: 'الحجز' },
  'settings.kds_monitor': { ku: 'مۆنیتەری KDS', ar: 'شاشة KDS' },
  'settings.inventory': { ku: 'کۆگا', ar: 'المخزون' },
  'settings.sg_finance': { ku: 'دارایی', ar: 'المالية' },
  'settings.void_items': { ku: 'سڕینەوەی بەرهەمەکان', ar: 'إلغاء الأصناف' },
  'settings.people': { ku: 'کەسەکان', ar: 'الأشخاص' },
  'settings.audit_log': { ku: 'لۆگی چاودێری', ar: 'سجل التدقيق' },
  'settings.users': { ku: 'بەکارهێنەران', ar: 'المستخدمون' },
  'settings.member': { ku: 'ئەندامان', ar: 'الأعضاء' },
  'settings.customer': { ku: 'کڕیارەکان', ar: 'العملاء' },
  'settings.marketing': { ku: 'بازاڕگەری', ar: 'التسويق' },
  'settings.whatsapp': { ku: 'واتساپ', ar: 'واتساب' },
}

function triLabel(node: PermNode): string {
  const l = PERM_L10N[node.key]
  return l ? `${l.ku} - ${node.label} - ${l.ar}` : node.label
}

// Maps each permission key to the module that must be enabled for it to show.
// null = always visible regardless of module settings.
const PERM_MODULE_MAP: Record<string, string | null> = {
  dashboard: null,
  'dashboard.access': null,
  'dashboard.pay': null,
  payment_screen: null,
  'payment_screen.wa': null,
  'dashboard.receipt': null,
  'dashboard.drawer': null,
  'dashboard.member': 'member',
  'dashboard.customer': 'customer',
  'dashboard.surcharge': null,
  'dashboard.gratuity': null,
  'dashboard.discount': null,
  'dashboard.note': null,
  'dashboard.split_bill': null,
  'dashboard.pay_later': 'pay_later',
  'dashboard.void': null,
  'dashboard.item_discount': null,
  'dashboard.transfer': null,
  'dashboard.price': null,
  'dashboard.order_screen': null,
  'dashboard.order.guest_edit': null,
  'dashboard.order.send_kitchen': null,
  'dashboard.cfd_order': null,
  'dashboard.header_buttons': null,
  'dashboard.btn_reports': null,
  'dashboard.btn_close_day': null,
  'dashboard.btn_audit_log': null,
  'dashboard.btn_staff': null,
  'dashboard.btn_waiter': null,
  'dashboard.btn_kds': 'kds',
  'dashboard.cfd': null,
  'dashboard.btn_guests': 'dine_in',
  'dashboard.btn_language': null,
  'dashboard.btn_inventory_bell': 'inventory',
  'dashboard.btn_print_queue': null,
  'dashboard.nav_buttons': null,
  'dashboard.btn_new_order': null,
  'dashboard.btn_qr_orders': null,
  'dashboard.btn_delivery': 'delivery',
  'dashboard.btn_takeout': 'takeout',
  'dashboard.btn_settings': null,
  'dashboard.page_access': null,
  cfd: null,
  dine_in: 'dine_in',
  driver_screen: 'delivery',
  delivery: 'delivery',
  takeout: 'takeout',
  kds: 'kds',
  guests: 'dine_in',
  manage_delivery: 'delivery',
  finance: null,
  menu: 'menu',
  settings: null,
  'finance.expense': 'expense',
  'finance.pay_later': 'pay_later',
  'finance.receipt': null,
  'finance.sales': 'sales',
  'finance.report': 'report',
  'settings.general': null,
  'settings.restaurant_info': null,
  'settings.preference': null,
  'settings.device': null,
  'settings.operations': null,
  'settings.dine_in': 'dine_in',
  'settings.delivery': 'delivery',
  'settings.takeout': 'takeout',
  'settings.bar': 'bar',
  'settings.reservation': 'reservation',
  'settings.kds_monitor': 'kds',
  'settings.inventory': 'inventory',
  'settings.sg_finance': null,
  'settings.void_items': null,
  'settings.people': null,
  'settings.audit_log': null,
  'settings.users': null,
  'settings.member': 'member',
  'settings.customer': 'customer',
  'settings.marketing': null,
  'settings.whatsapp': null,
}

// Leaves whose module is off can't be granted — the toggle for the parent's
// restaurant plan lives in /seller, not here. They still show, just locked,
// so "Select All" isn't silently incomplete with no explanation.
function moduleDisabledLeaves(tree: PermNode[], modules: Record<string, boolean>): Set<string> {
  const disabled = new Set<string>()
  const walk = (node: PermNode, inherited: boolean) => {
    const modKey = PERM_MODULE_MAP[node.key] ?? null
    const nodeDisabled = inherited || (modKey !== null && !isModuleEnabled(modules, modKey))
    if (!node.children) {
      if (nodeDisabled) disabled.add(node.key)
      return
    }
    node.children.forEach(c => walk(c, nodeDisabled))
  }
  tree.forEach(n => walk(n, false))
  return disabled
}

function moduleLabelFor(key: string): string | null {
  const modKey = PERM_MODULE_MAP[key]
  if (!modKey) return null
  return MODULES.find(m => m.key === modKey)?.label ?? modKey
}

function leafKeys(node: PermNode): string[] {
  if (!node.children) return [node.key]
  return node.children.flatMap(leafKeys)
}
function parentState(node: PermNode, perms: Permissions): boolean | 'mixed' {
  if (!node.children) return !!perms[node.key]
  const leaves = leafKeys(node)
  const on = leaves.filter(k => perms[k]).length
  if (on === 0) return false
  if (on === leaves.length) return true
  return 'mixed'
}

function PermRow({
  node,
  perms,
  depth = 0,
  onChange,
  disabledLeaves,
}: {
  node: PermNode
  perms: Permissions
  depth?: number
  onChange: (key: string, val: boolean) => void
  disabledLeaves: Set<string>
}) {
  const [open, setOpen] = useState(false)
  const isParent = !!node.children?.length
  const allLeaves = isParent ? leafKeys(node) : [node.key]
  const enabledLeaves = allLeaves.filter(k => !disabledLeaves.has(k))
  const locked = enabledLeaves.length === 0
  const state = isParent ? parentState(node, perms) : !!perms[node.key]
  const checked = state === true
  const mixed = state === 'mixed'
  const toggle = () => {
    if (locked) return
    if (isParent) {
      const target = state !== true
      enabledLeaves.forEach(k => onChange(k, target))
    } else onChange(node.key, !checked)
  }
  const requiresModule = locked ? moduleLabelFor(isParent ? (allLeaves[0] ?? node.key) : node.key) : null
  return (
    <>
      <div
        className={cn(
          'flex items-center gap-3 px-4 py-3 border-b border-white/5 transition-colors',
          depth > 0 && 'ps-12 bg-black/20',
          locked ? 'opacity-50' : 'hover:bg-white/3',
        )}
      >
        {isParent ? (
          <button
            onClick={() => setOpen(o => !o)}
            className="w-5 h-5 flex items-center justify-center text-white/30 hover:text-white/70 transition-colors shrink-0"
          >
            {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>
        ) : (
          <span className="w-5 shrink-0" />
        )}
        <button
          onClick={toggle}
          disabled={locked}
          className={cn(
            'w-5 h-5 rounded flex items-center justify-center border transition-all shrink-0',
            locked
              ? 'bg-white/5 border-white/10 cursor-not-allowed'
              : checked
                ? 'bg-amber-500 border-amber-500'
                : mixed
                  ? 'bg-amber-500/40 border-amber-500/60'
                  : 'bg-white/5 border-white/20 hover:border-white/40',
          )}
        >
          {checked && !locked && <Check className="w-3 h-3 text-white" strokeWidth={3} />}
          {mixed && !locked && <div className="w-2 h-0.5 bg-white rounded-full" />}
        </button>
        <span
          onClick={isParent ? () => setOpen(o => !o) : toggle}
          className={cn('text-sm flex-1 select-none text-white', locked ? 'cursor-not-allowed' : 'cursor-pointer')}
        >
          {triLabel(node)}
        </span>
        {locked && requiresModule && (
          <span className="text-[10px] px-1.5 py-0.5 rounded-md font-medium border border-white/10 bg-white/5 text-white/35 shrink-0">
            🔒 requires {requiresModule}
          </span>
        )}
      </div>
      {isParent &&
        open &&
        node.children!.map(child => (
          <PermRow
            key={child.key}
            node={child}
            perms={perms}
            depth={depth + 1}
            onChange={onChange}
            disabledLeaves={disabledLeaves}
          />
        ))}
    </>
  )
}

// ─── Main page ───────────────────────────────────────────────
export default function UsersPage() {
  const { t } = useLanguage()
  const supabase = createClient()
  const router = useRouter()

  const [pageTab, setPageTab] = useState<'staff' | 'roles'>('staff')

  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('tab') as typeof pageTab | null
    if (p && ['staff', 'roles'].includes(p)) setPageTab(p)
  }, [])

  const switchPageTab = (key: typeof pageTab) => {
    setPageTab(key)
    const url = new URL(window.location.href)
    if (key === 'staff') url.searchParams.delete('tab')
    else url.searchParams.set('tab', key)
    router.replace(url.pathname + url.search)
  }

  const [restaurantId, setRestaurantId] = useState<string | null>(null)
  const [, setMounted] = useState(false)
  const [restaurantModules, setRestaurantModules] = useState<Record<string, boolean>>({})

  // ── Staff state ──
  const [users, setUsers] = useState<StaffUser[]>([])
  const [loadingUsers, setLoadingUsers] = useState(true)
  const [saving, setSaving] = useState(false)
  const [modal, setModal] = useState<'add-edit' | 'permissions' | 'reset-pin' | 'delete-role' | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const [form, setForm] = useState<Omit<StaffUser, 'id'>>(EMPTY_STAFF)
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [selectedUser, setSelectedUser] = useState<StaffUser | null>(null)
  const [newPin, setNewPin] = useState('')
  const [saveError, setSaveError] = useState<string | null>(null)

  // ── Roles state ──
  const [roles, setRoles] = useState<RoleRecord[]>([])
  const [loadingRoles, setLoadingRoles] = useState(false)
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null)
  const [perms, setPerms] = useState<Permissions>({})
  const [addingRole, setAddingRole] = useState(false)
  const [newRoleName, setNewRoleName] = useState('')
  const [creatingRole, setCreatingRole] = useState(false)
  const [savingPerms, setSavingPerms] = useState(false)
  const [savedPerms, setSavedPerms] = useState(false)
  const [permError, setPermError] = useState<string | null>(null)
  const [deletingRoleId, setDeletingRoleId] = useState<string | null>(null)
  const [roleToDelete, setRoleToDelete] = useState<RoleRecord | null>(null)
  const [rightTab, setRightTab] = useState<'permissions' | 'staff' | 'message'>('permissions')
  const [messageText, setMessageText] = useState('')
  const [sendingMsg, setSendingMsg] = useState(false)
  const [sentMsg, setSentMsg] = useState(false)
  const [roleStaff, setRoleStaff] = useState<StaffMember[]>([])
  const [loadingRoleStaff, setLoadingRoleStaff] = useState(false)
  const [assigningId, setAssigningId] = useState<string | null>(null)
  const [editCustomRoleId, setEditCustomRoleId] = useState<string | null>(null)
  const [showQR, setShowQR] = useState(false)
  const [showInstallModal, setShowInstallModal] = useState(false)

  const [restaurantSlug, setRestaurantSlug] = useState<string | null>(null)
  // What a phone scans: offline, the PC's Wi-Fi address rather than 127.0.0.1.
  const shareOrigin = useShareOrigin()
  // Setup code in the POS login QR: scanning it makes that tablet / phone one
  // of the restaurant's devices (valid 15 minutes, several devices may use it).
  const [setupCode, setSetupCode] = useState<{ token: string; expiresAt: number } | null>(null)
  const loadSetupCode = useCallback(async () => {
    try {
      const res = await fetch('/api/settings/device-setup', { method: 'POST' })
      setSetupCode(res.ok ? await res.json() : null)
    } catch {
      setSetupCode(null)
    }
  }, [])
  useEffect(() => {
    if (!(showQR || showInstallModal)) return
    if (setupCode && setupCode.expiresAt - Date.now() > 60_000) return
    let cancelled = false
    fetch('/api/settings/device-setup', { method: 'POST' })
      .then(res => (res.ok ? res.json() : null))
      .then(code => {
        if (!cancelled) setSetupCode(code)
      })
      .catch(() => {
        if (!cancelled) setSetupCode(null)
      })
    return () => {
      cancelled = true
    }
  }, [showQR, showInstallModal]) // eslint-disable-line react-hooks/exhaustive-deps
  const posLoginUrl = `${shareOrigin}/pos/${restaurantSlug}/login${
    setupCode ? `?setup=${encodeURIComponent(setupCode.token)}` : ''
  }`

  useEffect(() => {
    const rid = localStorage.getItem('restaurant_id') ?? ''
    setRestaurantId(rid || null)
    setRestaurantSlug(localStorage.getItem('restaurant_slug'))
    setMounted(true)
    if (rid) {
      loadUsers(rid)
      loadRoles(rid)
      loadRoleStaff(rid)
      supabase
        .from('restaurants')
        .select('settings')
        .eq('id', rid)
        .maybeSingle()
        .then(({ data }) => {
          const modules = ((data?.settings as Record<string, unknown>)?.modules ?? {}) as Record<string, boolean>
          setRestaurantModules(modules)
        })
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── PWA install ──
  // The install must happen from the POS login page (which has the staff manifest
  // with start_url = /pos/slug/login). Installing from the dashboard would open
  // /dashboard instead of the PIN screen.
  const handleInstall = () => setShowInstallModal(true)

  // ── Staff loaders ──
  const loadUsers = async (rid: string) => {
    setLoadingUsers(true)
    const { data } = await supabase
      .from('staff')
      .select('id, name, email, phone, role, color, status')
      .eq('restaurant_id', rid)
      .order('created_at')
    setUsers(
      (data ?? []).map(s => ({
        id: s.id,
        name: s.name,
        email: s.email ?? '',
        phone: s.phone ?? '',
        role: s.role as Role,
        pin: '',
        color: s.color ?? ROLE_COLORS[s.role as Role],
        status: s.status as Status,
      })),
    )
    setLoadingUsers(false)
  }

  // ── Roles loaders ──
  const loadRoles = async (rid: string) => {
    setLoadingRoles(true)
    const { data } = await supabase.from('restaurant_roles').select('*').eq('restaurant_id', rid).order('created_at')
    setRoles((data ?? []) as RoleRecord[])
    setLoadingRoles(false)
  }
  const loadRoleStaff = async (rid: string) => {
    setLoadingRoleStaff(true)
    const { data } = await supabase
      .from('staff')
      .select('id, name, email, role, role_id')
      .eq('restaurant_id', rid)
      .order('name')
    setRoleStaff((data ?? []) as StaffMember[])
    setLoadingRoleStaff(false)
  }

  // ── Staff actions ──
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm(f => ({ ...f, [k]: v }))
  function openAdd() {
    setEditId(null)
    setForm(EMPTY_STAFF)
    setEditCustomRoleId(null)
    setModal('add-edit')
  }
  function openEdit(u: StaffUser) {
    setEditId(u.id)
    // PINs are hashed server-side — the field starts blank and blank keeps the current one.
    setForm({ name: u.name, email: u.email, phone: u.phone, role: u.role, pin: '', color: u.color, status: u.status })
    setEditCustomRoleId(roleStaff.find(s => s.id === u.id)?.role_id ?? null)
    setModal('add-edit')
  }
  function openPermissions(u: StaffUser) {
    setSelectedUser(u)
    setModal('permissions')
  }
  function openResetPin(u: StaffUser) {
    setSelectedUser(u)
    setNewPin('')
    setModal('reset-pin')
  }

  async function saveUser() {
    if (!form.name.trim() || !restaurantId) return
    setSaving(true)
    setSaveError(null)
    const color = ROLE_COLORS[form.role]
    // role_id is NOT NULL in DB — fall back to "No Role" role when none selected
    const noRoleId = roles.find(r => r.name === 'No Role')?.id ?? null
    const resolvedRoleId = editCustomRoleId ?? noRoleId
    try {
      if (editId) {
        const { staff: data } = await api<{ staff: StaffUser & { email: string | null; phone: string | null } }>(
          '/api/settings/staff',
          'PATCH',
          {
            id: editId,
            name: form.name,
            email: form.email || null,
            phone: form.phone || null,
            role: form.role,
            ...(form.pin ? { pin: form.pin } : {}),
            color,
            status: form.status,
            role_id: resolvedRoleId,
          },
        )
        setUsers(us =>
          us.map(u =>
            u.id === editId
              ? {
                  ...u,
                  name: data.name,
                  email: data.email ?? '',
                  phone: data.phone ?? '',
                  role: data.role as Role,
                  pin: '',
                  color: data.color,
                  status: data.status as Status,
                }
              : u,
          ),
        )
        setRoleStaff(prev => prev.map(s => (s.id === editId ? { ...s, role_id: resolvedRoleId } : s)))
      } else {
        const { staff: data } = await api<{ staff: StaffUser & { email: string | null; phone: string | null } }>(
          '/api/settings/staff',
          'POST',
          {
            name: form.name,
            email: form.email || null,
            phone: form.phone || null,
            role: form.role,
            pin: form.pin,
            color,
            status: form.status,
            role_id: resolvedRoleId,
          },
        )
        setUsers(us => [
          ...us,
          {
            id: data.id,
            name: data.name,
            email: data.email ?? '',
            phone: data.phone ?? '',
            role: data.role as Role,
            pin: '',
            color: data.color,
            status: data.status as Status,
          },
        ])
        setRoleStaff(prev => [
          ...prev,
          { id: data.id, name: data.name, email: data.email ?? '', role: data.role, role_id: resolvedRoleId },
        ])
      }
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Save failed')
      setSaving(false)
      return
    }
    setSaving(false)
    setModal(null)
  }
  async function savePin() {
    if (newPin.length !== 6 || !selectedUser) return
    setSaving(true)
    try {
      await api('/api/settings/staff', 'PATCH', { id: selectedUser.id, pin: newPin })
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Reset failed')
      setSaving(false)
      return
    }
    setSaving(false)
    setModal(null)
  }
  async function del(id: string) {
    if (deleteConfirm === id) {
      try {
        await api('/api/settings/staff', 'DELETE', { id })
      } catch {
        /* leave row on failure */ return
      }
      setUsers(us => us.filter(u => u.id !== id))
      setDeleteConfirm(null)
    } else {
      setDeleteConfirm(id)
      setTimeout(() => setDeleteConfirm(d => (d === id ? null : d)), 3000)
    }
  }
  async function toggleStatus(u: StaffUser) {
    const next: Status = u.status === 'active' ? 'inactive' : 'active'
    try {
      await api('/api/settings/staff', 'PATCH', { id: u.id, status: next })
    } catch {
      return
    }
    setUsers(us => us.map(s => (s.id === u.id ? { ...s, status: next } : s)))
  }

  // ── Roles actions ──
  const selectRole = (role: RoleRecord) => {
    setSelectedRoleId(role.id)
    setPerms(role.permissions ?? {})
    setSavedPerms(false)
  }
  const changePermission = (key: string, val: boolean) => {
    setPerms(p => ({ ...p, [key]: val }))
    setSavedPerms(false)
  }
  const createRole = async () => {
    if (!restaurantId || !newRoleName.trim()) return
    setCreatingRole(true)
    setPermError(null)
    try {
      const { role } = await api<{ role: RoleRecord }>('/api/settings/roles', 'POST', { name: newRoleName.trim() })
      setNewRoleName('')
      setAddingRole(false)
      await loadRoles(restaurantId)
      selectRole(role)
    } catch (e) {
      setPermError(e instanceof Error ? e.message : 'Could not create role')
    }
    setCreatingRole(false)
  }
  const savePermissions = async () => {
    if (!selectedRoleId || !restaurantId) return
    setSavingPerms(true)
    setPermError(null)
    try {
      await api('/api/settings/roles', 'PATCH', { id: selectedRoleId, permissions: perms })
      setSavedPerms(true)
      loadRoles(restaurantId)
    } catch (e) {
      setPermError(e instanceof Error ? e.message : 'Could not save permissions')
    }
    setSavingPerms(false)
  }
  const sendRoleMessage = async () => {
    if (!restaurantId || !messageText.trim() || !selectedRoleId) return
    setSendingMsg(true)
    const senderName =
      localStorage.getItem('pos_staff_name') ?? (localStorage.getItem('owner_session') === 'true' ? 'Owner' : null)
    const roleName = roles.find(r => r.id === selectedRoleId)?.name ?? null
    await supabase.from('role_messages').insert({
      restaurant_id: restaurantId,
      target_role: roleName,
      message: messageText.trim(),
      sender_name: senderName,
    })
    setSendingMsg(false)
    setSentMsg(true)
    setMessageText('')
    setTimeout(() => setSentMsg(false), 3000)
  }

  const deleteRole = async (id: string): Promise<boolean> => {
    if (!restaurantId) return false
    setDeletingRoleId(id)
    setPermError(null)
    try {
      await api('/api/settings/roles', 'DELETE', { id })
      if (selectedRoleId === id) {
        setSelectedRoleId(null)
        setPerms({})
      }
      loadRoles(restaurantId)
      setDeletingRoleId(null)
      return true
    } catch (e) {
      setPermError(e instanceof Error ? e.message : 'Could not delete role')
      setDeletingRoleId(null)
      return false
    }
  }
  const assignRole = async (staffId: string, roleId: string | null) => {
    if (!restaurantId) return
    // role_id is NOT NULL — use "No Role" when unassigning
    const noRoleId = roles.find(r => r.name === 'No Role')?.id ?? null
    const resolvedRoleId = roleId ?? noRoleId
    setAssigningId(staffId)
    try {
      await api('/api/settings/staff', 'PATCH', { id: staffId, role_id: resolvedRoleId })
      setRoleStaff(prev => prev.map(s => (s.id === staffId ? { ...s, role_id: resolvedRoleId } : s)))
    } catch {
      /* keep previous assignment on failure */
    }
    setAssigningId(null)
  }
  const disabledLeaves = moduleDisabledLeaves(PERMISSION_TREE, restaurantModules)
  const selectAll = () => {
    const all: Permissions = {}
    PERMISSION_TREE.flatMap(n => leafKeys(n)).forEach(k => {
      if (!disabledLeaves.has(k)) all[k] = true
    })
    setPerms(all)
    setSavedPerms(false)
  }
  const clearAll = () => {
    setPerms({})
    setSavedPerms(false)
  }

  const filtered = users.filter(
    u => u.name.toLowerCase().includes(search.toLowerCase()) || u.email.toLowerCase().includes(search.toLowerCase()),
  )
  const selectedRole = roles.find(r => r.id === selectedRoleId)

  return (
    <div className="w-full">
      {/* Page header */}
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.05, duration: 0.42, ease: 'circOut' }}
        className="flex items-center gap-3 mb-5"
      >
        <div className="w-10 h-10 rounded-2xl bg-amber-500/15 flex items-center justify-center">
          <Users className="w-5 h-5 text-amber-400" />
        </div>
        <div>
          <h1 className="text-lg font-bold text-white">{t.usr_title}</h1>
          <p className="text-xs text-white/40">{t.usr_subtitle}</p>
        </div>
      </motion.div>

      {/* Page-level tabs */}
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.12, duration: 0.42, ease: 'circOut' }}
        className="flex gap-1 mb-6 p-1 rounded-xl bg-white/4 border border-white/8 w-fit"
      >
        {(
          [
            ['staff', t.usr_staff_tab, Users],
            ['roles', t.usr_roles_tab, Shield],
          ] as const
        ).map(([tab, label, Icon]) => (
          <button
            key={tab}
            onClick={() => switchPageTab(tab)}
            className={cn(
              'flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all',
              pageTab === tab ? 'bg-amber-500 text-white shadow-sm' : 'text-white/40 hover:text-white/70',
            )}
          >
            <Icon className="w-4 h-4" />
            {label}
          </button>
        ))}
      </motion.div>

      {/* ══ STAFF TAB ══════════════════════════════════════════════ */}
      <AnimatePresence mode="wait">
        {pageTab === 'staff' && (
          <motion.div
            key="staff"
            className="max-w-4xl"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.28, ease: 'circOut' }}
          >
            <div className="flex items-center justify-between mb-4">
              <span className="px-2 py-0.5 rounded-full bg-white/8 text-xs text-white/50">
                {users.length} {t.usr_staff_count}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowQR(true)}
                  className="flex items-center gap-2 px-3 py-2 bg-white/6 hover:bg-white/10 border border-white/10 hover:border-white/20 text-white/60 hover:text-white text-sm font-medium rounded-xl active:scale-95 transition-all"
                  title="Show POS Login QR Code"
                >
                  <QrCode className="w-4 h-4" /> {t.usr_pos_qr}
                </button>
                <button
                  onClick={handleInstall}
                  title="Install POS App on staff devices"
                  className="flex items-center gap-2 px-3 py-2 bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/20 hover:border-indigo-500/40 text-indigo-300 hover:text-indigo-200 text-sm font-medium rounded-xl active:scale-95 transition-all"
                >
                  <Download className="w-4 h-4" /> {t.usr_install_app}
                </button>
              </div>
            </div>

            <div className="relative mb-4">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/25" />
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder={t.search}
                className="w-full pl-9 pr-4 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors"
              />
            </div>

            <AnimatePresence mode="wait">
              {loadingUsers ? (
                <motion.div
                  key="skel-users"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-2"
                >
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="h-[72px] rounded-2xl bg-white/5 border border-white/8 animate-pulse" />
                  ))}
                </motion.div>
              ) : (
                <motion.div
                  key="content-users"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.18 }}
                >
                  <AnimatedList className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                    {/* Add-new card */}
                    <button
                      onClick={openAdd}
                      className="min-h-[190px] rounded-2xl border-2 border-dashed border-white/15 hover:border-amber-500/40 hover:bg-amber-500/[0.04] flex flex-col items-center justify-center gap-2 text-white/40 hover:text-amber-400 transition-all active:scale-95"
                    >
                      <span className="w-11 h-11 rounded-full bg-white/5 flex items-center justify-center">
                        <Plus className="w-4 h-4" />
                      </span>
                      <span className="text-[11px] font-semibold">{t.usr_add}</span>
                    </button>
                    {filtered.map(u => {
                      const customRole = (() => {
                        const cr = roleStaff.find(s => s.id === u.id)
                        return cr?.role_id ? roles.find(r => r.id === cr.role_id) : null
                      })()
                      const armed = deleteConfirm === u.id
                      return (
                        <AnimatedItem key={u.id}>
                          <div
                            className={cn(
                              'flex h-full flex-col items-center rounded-2xl border bg-white/5 px-3 py-3 text-center transition-all',
                              u.status === 'active'
                                ? 'border-white/10 hover:border-white/20'
                                : 'border-white/5 opacity-55',
                            )}
                          >
                            <div className="relative shrink-0">
                              <div className="w-11 h-11 rounded-xl flex items-center justify-center text-sm font-bold text-white border bg-amber-500/15 border-amber-500/25">
                                {u.name
                                  .split(' ')
                                  .map(n => n[0])
                                  .join('')}
                              </div>
                              <div
                                className={cn(
                                  'absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#022658]',
                                  u.status === 'active' ? 'bg-emerald-400' : 'bg-white/20',
                                )}
                              />
                            </div>
                            <p className="mt-1.5 w-full text-sm font-bold text-white line-clamp-1">{u.name}</p>
                            {customRole ? (
                              <span className="mt-0.5 text-[10px] px-1.5 py-0.5 rounded-md font-medium border border-amber-500/30 bg-amber-500/10 text-amber-400">
                                {customRole.name}
                              </span>
                            ) : (
                              <span className="mt-0.5 text-[10px] px-1.5 py-0.5 rounded-md font-medium border border-white/10 bg-white/5 text-white/50">
                                No role
                              </span>
                            )}
                            {u.email && (
                              <p className="mt-0.5 text-[10px] text-white/45 line-clamp-1 w-full">{u.email}</p>
                            )}

                            <span className="my-2 h-px w-full bg-white/8" />

                            <div className="flex items-start justify-center gap-1 card-actions">
                              <div className="flex flex-col items-center gap-0.5">
                                <button
                                  onClick={() => del(u.id)}
                                  title={t.delete}
                                  className={cn(
                                    'w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95',
                                    armed
                                      ? 'bg-rose-500/90 text-white'
                                      : 'bg-rose-500/15 text-rose-400 hover:bg-rose-500/25',
                                  )}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                                <span
                                  className={cn('text-[8px] font-medium', armed ? 'text-rose-400' : 'text-white/40')}
                                >
                                  {armed ? t.confirm_delete : t.delete}
                                </span>
                              </div>
                              <div className="flex flex-col items-center gap-0.5">
                                <button
                                  onClick={() => openPermissions(u)}
                                  title="Permissions"
                                  className="w-8 h-8 rounded-lg bg-violet-500/15 text-violet-400 hover:bg-violet-500/25 flex items-center justify-center transition-all active:scale-95"
                                >
                                  <Shield className="w-3.5 h-3.5" />
                                </button>
                                <span className="text-[8px] font-medium text-white/40">Perms</span>
                              </div>
                              <div className="flex flex-col items-center gap-0.5">
                                <button
                                  onClick={() => openResetPin(u)}
                                  title="Reset PIN"
                                  className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-400 hover:bg-amber-500/25 flex items-center justify-center transition-all active:scale-95"
                                >
                                  <Key className="w-3.5 h-3.5" />
                                </button>
                                <span className="text-[8px] font-medium text-white/40">PIN</span>
                              </div>
                              <div className="flex flex-col items-center gap-0.5">
                                <button
                                  onClick={() => toggleStatus(u)}
                                  className={cn(
                                    'w-8 h-8 rounded-lg flex items-center justify-center transition-all active:scale-95',
                                    u.status === 'active'
                                      ? 'bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25'
                                      : 'bg-white/5 text-white/30 hover:bg-white/10',
                                  )}
                                >
                                  {u.status === 'active' ? (
                                    <ToggleRight className="w-4 h-4" />
                                  ) : (
                                    <ToggleLeft className="w-4 h-4" />
                                  )}
                                </button>
                                <span className="text-[8px] font-medium text-white/40">{t.active}</span>
                              </div>
                              <div className="flex flex-col items-center gap-0.5">
                                <button
                                  onClick={() => openEdit(u)}
                                  title={t.edit}
                                  className="w-8 h-8 rounded-lg bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 flex items-center justify-center transition-all active:scale-95"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <span className="text-[8px] font-medium text-white/40">{t.edit}</span>
                              </div>
                            </div>
                          </div>
                        </AnimatedItem>
                      )
                    })}
                    {filtered.length === 0 && (
                      <div className="col-span-full text-center py-12 text-white/25 text-sm">{t.usr_no_data}</div>
                    )}
                  </AnimatedList>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}

        {/* ══ ROLES TAB ══════════════════════════════════════════════ */}
        {pageTab === 'roles' && (
          <motion.div
            key="roles"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.28, ease: 'circOut' }}
            className="flex flex-col lg:flex-row gap-5 lg:items-start max-w-6xl"
          >
            {/* Left: role list */}
            <div className="w-full lg:w-60 shrink-0 space-y-2">
              <div className="rounded-2xl border border-white/8 bg-white/3 overflow-hidden">
                <div className="px-4 py-3 border-b border-white/6 flex items-center gap-2">
                  <Shield className="w-4 h-4 text-amber-400/60" />
                  <span className="text-xs font-bold text-white/50 uppercase tracking-wider">Roles</span>
                  {roles.length > 0 && (
                    <span className="ml-auto px-1.5 py-0.5 rounded-full text-[10px] font-bold text-white/40 bg-white/8">
                      {roles.length}
                    </span>
                  )}
                </div>
                {loadingRoles ? (
                  <div className="p-2 space-y-1.5">
                    {Array.from({ length: 3 }).map((_, i) => (
                      <div key={i} className="h-9 rounded-xl bg-white/5 border border-white/8 animate-pulse" />
                    ))}
                  </div>
                ) : roles.length === 0 ? (
                  <p className="text-center py-6 text-xs text-white/25">No roles yet</p>
                ) : (
                  <div className="p-1.5 space-y-0.5">
                    {roles.map(role => {
                      const staffCount = roleStaff.filter(s => s.role_id === role.id).length
                      return (
                        <div
                          key={role.id}
                          onClick={() => selectRole(role)}
                          className={cn(
                            'flex items-center gap-2 px-3 py-2.5 rounded-xl cursor-pointer border transition-all group',
                            selectedRoleId === role.id
                              ? 'bg-amber-500/15 border-amber-500/25 text-white'
                              : 'border-white/8 bg-white/[0.03] text-white/80 hover:text-white hover:border-white/15 hover:bg-white/5',
                          )}
                        >
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium truncate">{role.name}</p>
                            {staffCount > 0 && <p className="text-[10px] text-white/50">{staffCount} staff</p>}
                          </div>
                          <button
                            onClick={e => {
                              e.stopPropagation()
                              setRoleToDelete(role)
                              setModal('delete-role')
                            }}
                            disabled={deletingRoleId === role.id}
                            className="w-5 h-5 rounded flex items-center justify-center text-white/20 hover:text-rose-400 opacity-0 group-hover:opacity-100 disabled:opacity-50 transition-all shrink-0"
                          >
                            {deletingRoleId === role.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Trash2 className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {addingRole ? (
                <div className="rounded-2xl border border-white/8 bg-white/3 p-3 space-y-2">
                  <input
                    autoFocus
                    value={newRoleName}
                    onChange={e => setNewRoleName(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') createRole()
                      if (e.key === 'Escape') {
                        setAddingRole(false)
                        setNewRoleName('')
                      }
                    }}
                    placeholder="Role name…"
                    className="w-full px-3 py-2 rounded-xl text-sm text-white bg-white/5 border border-white/10 focus:border-amber-500/50 outline-none placeholder:text-white/20"
                  />
                  <div className="flex gap-1.5">
                    <button
                      onClick={createRole}
                      disabled={creatingRole || !newRoleName.trim()}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold text-white bg-amber-500 disabled:opacity-40 transition-all active:scale-95"
                    >
                      {creatingRole ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}{' '}
                      Create
                    </button>
                    <button
                      onClick={() => {
                        setAddingRole(false)
                        setNewRoleName('')
                      }}
                      className="px-3 py-2 rounded-xl text-xs text-white/30 hover:text-white/60 bg-white/5 transition-all"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setAddingRole(true)}
                  className="w-full flex flex-col items-center justify-center gap-1.5 py-4 rounded-2xl border-2 border-dashed border-white/15 text-white/40 hover:text-amber-400 hover:border-amber-500/40 hover:bg-amber-500/[0.04] transition-all active:scale-[0.98]"
                >
                  <span className="w-9 h-9 rounded-full bg-white/5 flex items-center justify-center">
                    <Plus className="w-4 h-4" />
                  </span>
                  <span className="text-[11px] font-semibold">New Role</span>
                </button>
              )}
            </div>

            {/* Right panel */}
            <div className="flex-1 min-w-0">
              {!selectedRole ? (
                <div className="rounded-2xl border border-white/8 bg-white/3 flex flex-col items-center justify-center h-64 gap-3">
                  <Shield className="w-10 h-10 text-white/10" />
                  <p className="text-sm text-white/30">Select a role from the left to edit</p>
                </div>
              ) : (
                <div className="rounded-2xl border border-white/8 bg-white/3 overflow-hidden">
                  <div className="px-4 sm:px-5 py-3 border-b border-white/6 flex flex-wrap items-center gap-x-3 gap-y-2">
                    <Shield className="w-4 h-4 text-amber-400 shrink-0" />
                    <span className="text-sm font-bold text-white truncate min-w-0">{selectedRole.name}</span>
                    <div className="flex gap-1 ms-2 sm:ms-4 p-0.5 rounded-lg bg-white/5 border border-white/8">
                      <button
                        onClick={() => setRightTab('permissions')}
                        className={cn(
                          'px-3 py-1 rounded-md text-xs font-semibold transition-all',
                          rightTab === 'permissions'
                            ? 'bg-amber-500 text-white shadow-sm'
                            : 'text-white/40 hover:text-white/70',
                        )}
                      >
                        <span className="flex items-center gap-1.5">
                          <Shield className="w-3 h-3" /> Permissions
                        </span>
                      </button>
                      <button
                        onClick={() => setRightTab('staff')}
                        className={cn(
                          'px-3 py-1 rounded-md text-xs font-semibold transition-all',
                          rightTab === 'staff'
                            ? 'bg-amber-500 text-white shadow-sm'
                            : 'text-white/40 hover:text-white/70',
                        )}
                      >
                        <span className="flex items-center gap-1.5">
                          <Users className="w-3 h-3" /> Staff
                        </span>
                      </button>
                      <button
                        onClick={() => setRightTab('message')}
                        className={cn(
                          'px-3 py-1 rounded-md text-xs font-semibold transition-all',
                          rightTab === 'message'
                            ? 'bg-amber-500 text-white shadow-sm'
                            : 'text-white/40 hover:text-white/70',
                        )}
                      >
                        <span className="flex items-center gap-1.5">
                          <MessageCircle className="w-3 h-3" /> Message
                        </span>
                      </button>
                    </div>
                    {rightTab === 'permissions' && (
                      <div className="ms-auto flex items-center gap-3">
                        {permError && <span className="text-xs text-rose-400">{permError}</span>}
                        {savedPerms && !permError && (
                          <span className="flex items-center gap-1 text-xs text-emerald-400">
                            <Check className="w-3 h-3" /> Saved
                          </span>
                        )}
                        <button
                          onClick={savePermissions}
                          disabled={savingPerms}
                          className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-bold text-white bg-amber-500 hover:bg-amber-400 disabled:opacity-50 transition-all active:scale-95"
                        >
                          {savingPerms ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}{' '}
                          Save
                        </button>
                      </div>
                    )}
                  </div>

                  {rightTab === 'permissions' && (
                    <>
                      <div className="px-5 py-2 border-b border-white/4 flex items-center gap-3">
                        <button
                          onClick={selectAll}
                          className="text-[11px] text-amber-400/70 hover:text-amber-400 transition-colors"
                        >
                          Select All
                        </button>
                        <span className="text-white/15">·</span>
                        <button
                          onClick={clearAll}
                          className="text-[11px] text-white/60 hover:text-white/90 transition-colors"
                        >
                          Clear All
                        </button>
                      </div>
                      <div>
                        {PERMISSION_TREE.map(node => (
                          <PermRow
                            key={node.key}
                            node={node}
                            perms={perms}
                            onChange={changePermission}
                            disabledLeaves={disabledLeaves}
                          />
                        ))}
                      </div>
                    </>
                  )}

                  {rightTab === 'message' && (
                    <div className="p-5 space-y-4">
                      <div>
                        <p className="text-xs text-white/50 mb-1 font-medium">Send a message to</p>
                        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/20 w-fit">
                          <MessageCircle className="w-3.5 h-3.5 text-amber-400" />
                          <span className="text-xs font-semibold text-amber-300">{selectedRole.name}</span>
                        </div>
                        <p className="text-[11px] text-white/30 mt-2">
                          All staff assigned to this role will see your message as a notification.
                        </p>
                      </div>
                      <textarea
                        value={messageText}
                        onChange={e => setMessageText(e.target.value)}
                        placeholder="Type your message…"
                        rows={4}
                        className="w-full px-3.5 py-3 rounded-xl bg-white/5 border border-white/10 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors resize-none"
                      />
                      <button
                        onClick={sendRoleMessage}
                        disabled={sendingMsg || !messageText.trim()}
                        className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold text-white bg-amber-500 hover:bg-amber-400 disabled:opacity-40 transition-all active:scale-95 shadow-lg shadow-amber-500/20"
                      >
                        {sendingMsg ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : sentMsg ? (
                          <>
                            <Check className="w-4 h-4" /> Sent!
                          </>
                        ) : (
                          <>
                            <Send className="w-4 h-4" /> Send Message
                          </>
                        )}
                      </button>
                    </div>
                  )}

                  {rightTab === 'staff' && (
                    <div className="p-4">
                      <p className="text-xs text-white/30 mb-3">
                        Staff assigned to <span className="text-amber-400 font-semibold">{selectedRole.name}</span> will
                        inherit its permissions.
                      </p>
                      {loadingRoleStaff ? (
                        <div className="space-y-2">
                          {Array.from({ length: 3 }).map((_, i) => (
                            <div
                              key={i}
                              className="h-[58px] rounded-2xl bg-white/5 border border-white/8 animate-pulse"
                            />
                          ))}
                        </div>
                      ) : roleStaff.length === 0 ? (
                        <p className="text-center py-8 text-sm text-white/25">No staff members found</p>
                      ) : (
                        <div className="space-y-2">
                          {roleStaff.map(member => {
                            const isAssigned = member.role_id === selectedRole.id
                            return (
                              <div
                                key={member.id}
                                className={cn(
                                  'flex items-center gap-3 px-4 py-3 rounded-2xl border transition-all',
                                  isAssigned ? 'border-amber-500/30 bg-amber-500/8' : 'border-white/8 bg-white/2',
                                )}
                              >
                                <div className="w-8 h-8 rounded-xl bg-white/8 flex items-center justify-center shrink-0">
                                  <UserCircle className="w-4 h-4 text-white/40" />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-sm font-medium text-white truncate">{member.name || '—'}</p>
                                  <p className="text-[11px] text-white/55 truncate">
                                    {member.email} · {member.role}
                                  </p>
                                </div>
                                {assigningId === member.id ? (
                                  <Loader2 className="w-4 h-4 animate-spin text-amber-400 shrink-0" />
                                ) : isAssigned ? (
                                  <button
                                    onClick={() => assignRole(member.id, null)}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-amber-400 border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 transition-all active:scale-95"
                                  >
                                    <Check className="w-3 h-3" /> Assigned
                                  </button>
                                ) : (
                                  <button
                                    onClick={() => assignRole(member.id, selectedRole.id)}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white/40 border border-white/10 hover:border-amber-500/30 hover:text-amber-400 hover:bg-amber-500/8 transition-all active:scale-95"
                                  >
                                    <Plus className="w-3 h-3" /> Assign
                                  </button>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── ADD/EDIT STAFF MODAL ── */}
      {modal === 'add-edit' && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md bg-[#0d1220]/95 backdrop-blur-2xl border border-white/15 rounded-3xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between p-6 border-b border-white/8">
              <h2 className="text-base font-semibold text-white">{editId ? t.edit : t.usr_add}</h2>
              <button
                onClick={() => setModal(null)}
                className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-all active:scale-95"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
              <div>
                <label className="block text-xs text-white/50 mb-1.5 font-medium">{t.usr_name} *</label>
                <input
                  value={form.name}
                  onChange={e => set('name', e.target.value)}
                  placeholder="e.g. Layla Hassan"
                  className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-amber-500/50 transition-colors"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">Email</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={e => set('email', e.target.value)}
                    placeholder="optional"
                    className="w-full px-3 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/20 focus:outline-none focus:border-amber-500/50 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-xs text-white/50 mb-1.5 font-medium">Phone</label>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={e => set('phone', e.target.value)}
                    placeholder="optional"
                    className="w-full px-3 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/20 focus:outline-none focus:border-amber-500/50 transition-colors"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-white/50 mb-1.5 font-medium">Role</label>
                {roles.length === 0 ? (
                  <p className="text-xs text-white/30 py-3 px-3.5 rounded-xl bg-white/3 border border-white/8">
                    No roles yet — create one in the <span className="text-amber-400">Role Permissions</span> tab first.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    <button
                      onClick={() => setEditCustomRoleId(null)}
                      className={cn(
                        'w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm border transition-all',
                        editCustomRoleId === null
                          ? 'bg-white/8 border-white/20 text-white'
                          : 'bg-white/3 border-white/8 text-white/40 hover:border-white/15',
                      )}
                    >
                      <span className="w-2 h-2 rounded-full bg-white/20 shrink-0" />
                      None
                    </button>
                    {roles.map(r => (
                      <button
                        key={r.id}
                        onClick={() => setEditCustomRoleId(r.id)}
                        className={cn(
                          'w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm border transition-all',
                          editCustomRoleId === r.id
                            ? 'bg-amber-500/15 border-amber-500/30 text-white'
                            : 'bg-white/3 border-white/8 text-white/40 hover:border-white/15',
                        )}
                      >
                        <Shield
                          className={cn(
                            'w-3.5 h-3.5 shrink-0',
                            editCustomRoleId === r.id ? 'text-amber-400' : 'text-white/25',
                          )}
                        />
                        {r.name}
                        {editCustomRoleId === r.id && <Check className="w-3.5 h-3.5 text-amber-400 ml-auto" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <label className="block text-xs text-white/50 mb-1.5 font-medium">
                  {t.usr_pin} <span className="text-white/25">{t.usr_4_digits}</span>
                </label>
                <div className="relative">
                  <Key className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/25" />
                  <input
                    type="password"
                    maxLength={6}
                    value={form.pin}
                    onChange={e => set('pin', e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder={editId ? t.usr_pin_keep : t.usr_pin_ph}
                    className="w-full pl-8 pr-3 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/20 focus:outline-none focus:border-amber-500/50 transition-colors font-mono tracking-widest"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between p-3 bg-white/3 rounded-xl">
                <span className="text-sm text-white/70">Active</span>
                <button
                  onClick={() => set('status', form.status === 'active' ? 'inactive' : 'active')}
                  className="active:scale-95"
                >
                  {form.status === 'active' ? (
                    <ToggleRight className="w-6 h-6 text-amber-400" />
                  ) : (
                    <ToggleLeft className="w-6 h-6 text-white/25" />
                  )}
                </button>
              </div>
            </div>
            {saveError && (
              <div className="mx-6 mb-2 px-4 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-400 text-xs">
                {saveError}
              </div>
            )}
            <div className="flex gap-3 p-6 border-t border-white/8">
              <button
                onClick={() => setModal(null)}
                className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 text-sm font-medium transition-all active:scale-95"
              >
                {t.cancel}
              </button>
              <button
                onClick={saveUser}
                disabled={!form.name.trim() || (!editId && !form.pin) || saving}
                className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-40 text-white text-sm font-medium transition-all active:scale-95 flex items-center justify-center gap-2"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {editId ? t.save_changes : t.usr_add}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── PERMISSIONS MODAL ── */}
      {modal === 'permissions' && selectedUser && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm bg-[#0d1220]/95 backdrop-blur-2xl border border-white/15 rounded-3xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between p-5 border-b border-white/8">
              <div className="flex items-center gap-3">
                <Shield className="w-5 h-5 text-violet-400" />
                <div>
                  <p className="text-sm font-semibold text-white">{selectedUser.name}</p>
                  <p className={cn('text-xs', roleConfig(selectedUser.role).color)}>
                    {roleConfig(selectedUser.role).label}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setModal(null)}
                className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-all active:scale-95"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5">
              <p className="text-xs text-white/40 mb-3 uppercase tracking-widest font-semibold">Access Permissions</p>
              <div className="space-y-2">
                {roleConfig(selectedUser.role).permissions.map(p => (
                  <div key={p} className="flex items-center gap-2.5 py-2 border-b border-white/5 last:border-0">
                    <div className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                    <span className="text-sm text-white/70">{p}</span>
                  </div>
                ))}
              </div>
              <p className="text-xs text-white/25 mt-4 text-center">
                To change permissions, update the user&apos;s role
              </p>
            </div>
            <div className="p-5 pt-0">
              <button
                onClick={() => {
                  setModal(null)
                  openEdit(selectedUser)
                }}
                className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 text-sm font-medium transition-all active:scale-95"
              >
                Change Role
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── RESET PIN MODAL ── */}
      {modal === 'reset-pin' && selectedUser && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm bg-[#0d1220]/95 backdrop-blur-2xl border border-white/15 rounded-3xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between p-5 border-b border-white/8">
              <div className="flex items-center gap-3">
                <Key className="w-5 h-5 text-amber-400" />
                <div>
                  <p className="text-sm font-semibold text-white">Reset PIN</p>
                  <p className="text-xs text-white/40">{selectedUser.name}</p>
                </div>
              </div>
              <button
                onClick={() => setModal(null)}
                className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-all active:scale-95"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="flex justify-center gap-4 py-4">
                {[0, 1, 2, 3, 4, 5].map(i => (
                  <div
                    key={i}
                    className={cn(
                      'w-4 h-4 rounded-full border-2 transition-all',
                      i < newPin.length ? 'bg-amber-400 border-amber-400 scale-110' : 'bg-transparent border-white/25',
                    )}
                  />
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k, i) => (
                  <button
                    key={i}
                    disabled={!k}
                    onClick={() => {
                      if (k === '⌫') setNewPin(p => p.slice(0, -1))
                      else if (newPin.length < 6) setNewPin(p => p + k)
                    }}
                    className={cn(
                      'h-12 rounded-xl text-sm font-semibold transition-all active:scale-95',
                      !k
                        ? 'cursor-default'
                        : k === '⌫'
                          ? 'bg-white/5 border border-white/8 text-white/50 hover:bg-white/10'
                          : 'bg-white/8 border border-white/12 text-white hover:bg-white/15',
                    )}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex gap-3 p-5 border-t border-white/8">
              <button
                onClick={() => setModal(null)}
                className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 text-sm font-medium transition-all active:scale-95"
              >
                {t.cancel}
              </button>
              <button
                onClick={savePin}
                disabled={newPin.length !== 6 || saving}
                className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-40 text-white text-sm font-medium transition-all active:scale-95 flex items-center justify-center gap-2"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t.save_changes}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── DELETE ROLE CONFIRM MODAL ── */}
      {modal === 'delete-role' && roleToDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          onClick={() => {
            setModal(null)
            setRoleToDelete(null)
            setPermError(null)
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-sm bg-[#0d1220]/95 backdrop-blur-2xl border border-white/15 rounded-3xl p-6 shadow-2xl"
          >
            <div className="flex items-center gap-3">
              <span className="w-10 h-10 rounded-full bg-rose-500/15 flex items-center justify-center shrink-0">
                <Trash2 className="w-4 h-4 text-rose-400" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">{t.usr_delete_role}</p>
                <p className="text-xs text-white/40 truncate">{roleToDelete.name}</p>
              </div>
            </div>
            <p className="text-sm text-white/60 leading-relaxed mt-4">
              {t.usr_delete_role_pre}
              <span className="text-white font-medium">{roleToDelete.name}</span>
              {t.usr_delete_role_after}
            </p>
            {permError && <p className="text-xs text-rose-400 mt-2">{permError}</p>}
            <div className="flex gap-2 mt-5">
              <button
                onClick={() => {
                  setModal(null)
                  setRoleToDelete(null)
                  setPermError(null)
                }}
                className="flex-1 py-2.5 rounded-xl bg-white/8 text-white/70 text-sm font-semibold hover:bg-white/12 active:scale-95 transition-all"
              >
                {t.cancel}
              </button>
              <button
                onClick={async () => {
                  const ok = await deleteRole(roleToDelete.id)
                  if (ok) {
                    setModal(null)
                    setRoleToDelete(null)
                  }
                }}
                disabled={deletingRoleId === roleToDelete.id}
                className="flex-1 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-600 disabled:opacity-40 text-white text-sm font-semibold active:scale-95 transition-all flex items-center justify-center gap-2"
              >
                {deletingRoleId === roleToDelete.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />} {t.delete}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── INSTALL PWA MODAL ── */}
      {showInstallModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          onClick={() => setShowInstallModal(false)}
        >
          <div
            className="relative w-full max-w-sm bg-[#0d1220]/98 backdrop-blur-2xl border border-white/15 rounded-3xl shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-6 border-b border-white/8">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/15 flex items-center justify-center">
                  <Download className="w-5 h-5 text-indigo-400" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-white">Install POS App</p>
                  <p className="text-xs text-white/40">Add to home screen for quick PIN login</p>
                </div>
              </div>
              <button
                onClick={() => setShowInstallModal(false)}
                className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-all active:scale-95"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {/* QR code */}
              {restaurantSlug && (
                <div className="flex flex-col items-center gap-2">
                  <div className="p-3 bg-white rounded-2xl shadow-lg">
                    <QRCodeSVG
                      value={posLoginUrl}
                      size={160}
                      bgColor="#ffffff"
                      fgColor="#0d1220"
                      level="M"
                      includeMargin={false}
                    />
                  </div>
                  <p className="text-[11px] text-white/35 text-center">Scan on your device to open the POS login</p>
                  {setupCode && <p className="text-[11px] text-amber-400/80 text-center">{t.usr_setup_valid}</p>}
                </div>
              )}

              {/* Instructions */}
              <div className="space-y-2">
                <div className="flex items-start gap-3 p-3.5 rounded-xl bg-amber-500/8 border border-amber-500/15">
                  <span className="text-base mt-0.5">💡</span>
                  <div>
                    <p className="text-xs font-semibold text-amber-300 mb-1">How to install</p>
                    <p className="text-[11px] text-white/50 leading-relaxed">
                      Open the POS Login page on the staff device. An{' '}
                      <span className="text-white/70 font-semibold">Install App</span> button will appear at the bottom
                      — tap it to install.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3 p-3.5 rounded-xl bg-green-500/8 border border-green-500/15">
                  <span className="text-base mt-0.5">🤖</span>
                  <div>
                    <p className="text-xs font-semibold text-green-400 mb-1">Android (Chrome)</p>
                    <p className="text-[11px] text-white/50 leading-relaxed">
                      Open the URL → tap <span className="text-white/70 font-semibold">Install App</span> button, or ⋮ →{' '}
                      <span className="text-white/70 font-semibold">Add to Home Screen</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3 p-3.5 rounded-xl bg-blue-500/8 border border-blue-500/15">
                  <span className="text-base mt-0.5">🍎</span>
                  <div>
                    <p className="text-xs font-semibold text-blue-400 mb-1">iPhone / iPad (Safari)</p>
                    <p className="text-[11px] text-white/50 leading-relaxed">
                      Open in Safari → tap <span className="text-white/70 font-semibold">Share ⎙</span> →{' '}
                      <span className="text-white/70 font-semibold">Add to Home Screen</span>
                    </p>
                  </div>
                </div>
              </div>

              {/* Open in new tab */}
              <button
                onClick={() => {
                  window.open(`/pos/${restaurantSlug}/login`, '_blank')
                  setShowInstallModal(false)
                }}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-sm font-semibold transition-all active:scale-95 flex items-center justify-center gap-2"
              >
                <Smartphone className="w-4 h-4" /> Open POS Login Page
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── QR CODE MODAL ── */}
      {showQR && restaurantId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          onClick={() => setShowQR(false)}
        >
          <div
            className="relative w-full max-w-sm bg-[#0d1220]/98 backdrop-blur-2xl border border-white/15 rounded-3xl shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-white/8">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-500/15 flex items-center justify-center">
                  <QrCode className="w-5 h-5 text-amber-400" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-white">POS Login QR</p>
                  <p className="text-xs text-white/40">Scan to open staff PIN login</p>
                </div>
              </div>
              <button
                onClick={() => setShowQR(false)}
                className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-white/50 hover:text-white transition-all active:scale-95"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* QR code */}
            <div className="flex flex-col items-center p-8 gap-5">
              <div className="p-4 bg-white rounded-2xl shadow-xl">
                <QRCodeSVG
                  value={posLoginUrl}
                  size={200}
                  bgColor="#ffffff"
                  fgColor="#0d1220"
                  level="M"
                  includeMargin={false}
                />
              </div>

              {setupCode && (
                <div className="flex items-center gap-3">
                  <p className="text-xs text-amber-400/80">{t.usr_setup_valid}</p>
                  <button
                    onClick={loadSetupCode}
                    className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-white/70 transition-all active:scale-95"
                  >
                    {t.usr_setup_new}
                  </button>
                </div>
              )}

              {/* URL label */}
              <div className="w-full bg-white/4 border border-white/8 rounded-xl px-4 py-3 text-center">
                <p className="text-[11px] text-white/35 mb-1 uppercase tracking-wider font-semibold">Login URL</p>
                <p dir="ltr" className="text-xs text-amber-400 font-mono break-all leading-relaxed">
                  {shareOrigin.replace(/^https?:\/\//, '')}/pos/{restaurantSlug}/login
                </p>
              </div>

              {/* Instructions */}
              <div className="w-full space-y-2">
                <div className="flex items-start gap-2.5 p-3 bg-white/3 rounded-xl">
                  <Smartphone className="w-4 h-4 text-white/40 shrink-0 mt-0.5" />
                  <p className="text-xs text-white/50 leading-relaxed">
                    Print this QR and place it near your POS tablet. Staff scan it to open the PIN login screen
                    instantly.
                  </p>
                </div>
              </div>

              {/* Print button */}
              <button
                onClick={() => window.print()}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-sm font-medium transition-all active:scale-95"
              >
                Print QR Code
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
