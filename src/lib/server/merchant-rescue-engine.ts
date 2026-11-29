import { randomUUID } from 'crypto';
import { adminFirestore } from '@/firebase/admin';
import { sendEmail } from '@/lib/mailer';
import { AppConfig } from '@/lib/config';
import { getLocaleDefinition, type LocaleCode } from '@/lib/i18n/config';
import { fastJsonCompletion } from './fast-llm';
import { isEmailSuppressed } from './suppression';
import { logZenGtmActivity } from './zengtm-campaigns';
import {
  getFullLifecycleSnapshot,
  sendFounderHotAlert,
  formatUsageMinutesLabel,
  type ActivationMerchant,
  type WhatsAppRescueQueueItem,
} from './gtm-lifecycle';

export interface PersonalizedRescuePack {
  touchNumber: 1 | 2;
  language: LocaleCode;
  languageLabel: string;
  subject: string;
  emailText: string;
  emailHtml: string;
  whatsappMessage: string;
  angleSummary: string;
  provider: string;
  model: string;
  usedFallback: boolean;
}

export interface RescueEligibilityResult {
  eligible: boolean;
  touchNumber: 1 | 2 | null;
  reason: string;
}

export interface DispatchMerchantRescueResult {
  success: boolean;
  emailSent: boolean;
  whatsappQueued: boolean;
  pack?: PersonalizedRescuePack;
  provider?: string;
  error?: string;
  skippedReason?: string;
}

export interface AutopilotRescueRunItem {
  businessId: string;
  businessName: string;
  email: string;
  language: LocaleCode;
  intentTier: ActivationMerchant['intentTier'];
  intentScore: number;
  usageSeconds: number;
  touchNumber: 1 | 2;
  status: 'sent' | 'dry_run' | 'skipped' | 'failed';
  whatsappQueued: boolean;
  subject?: string;
  reason?: string;
}

export interface AutopilotRescueRunResult {
  startedAt: string;
  finishedAt: string;
  trigger: 'cron' | 'manual';
  dryRun: boolean;
  evaluated: number;
  eligible: number;
  sent: number;
  whatsappQueued: number;
  skipped: number;
  failed: number;
  highIntentRescued: number;
  stoppedByTimeBudget: boolean;
  items: AutopilotRescueRunItem[];
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isMerchantNigerian(merchant: Pick<ActivationMerchant, 'country' | 'currency'>): boolean {
  return (
    String(merchant.currency || '').toUpperCase() === 'NGN' ||
    /nigeria|lagos|abuja|ibadan|kano|port harcourt/i.test(String(merchant.country || ''))
  );
}

function cleanOwnerFirstName(ownerName?: string | null, businessName?: string): string {
  const raw = String(ownerName || '').trim();
  if (!raw || /^(merchant|admin|owner|user|unknown)$/i.test(raw)) return '';
  if (businessName && raw.toLowerCase() === businessName.trim().toLowerCase()) return '';
  const first = raw.split(/\s+/)[0] || '';
  if (first.length < 2 || first.includes('@')) return '';
  return first;
}

/**
 * Pure domain-specific workflow pain hint tailored to the merchant's business category & language.
 * Keeps founder outreach grounded in real store operations (pharmacy expiry/blisters, fashion variants, etc.).
 */
export function getCategoryWorkflowHint(category: string | null | undefined, locale: LocaleCode): string {
  const cat = String(category || '').toLowerCase();
  const isPharmacy = /pharm|health|med|drug|clinic|optic|cosmet|beauty|skin/i.test(cat);
  const isGrocery = /supermarket|grocery|mini.?mart|provision|food|beverage|store/i.test(cat);
  const isElectronics = /electron|phone|mobile|gadget|computer|tech|repair/i.test(cat);
  const isFashion = /fashion|cloth|boutique|apparel|shoe|jewel|accessor/i.test(cat);
  const isRestaurant = /restaurant|cafe|bakery|bar|kitchen|lounge|fast.?food/i.test(cat);
  const isWholesale = /wholesale|distribut|supply|b2b|hardware|auto|spare/i.test(cat);

  if (locale === 'fr') {
    if (isPharmacy) return "gestion des dates d'expiration/lots, vente en plaquette ou en boîte, format du reçu";
    if (isGrocery) return 'lecture des codes-barres, gestion carton/unité, caisse rapide hors ligne';
    if (isElectronics) return 'suivi des numéros de série/IMEI, garanties, paiements partiels';
    if (isFashion) return 'variantes de tailles/couleurs, lots, suivi des commandes clients';
    if (isRestaurant) return 'prise de commande rapide, tickets de caisse, suivi des marges';
    if (isWholesale) return 'factures clients, suivi des créances, tarifs de gros';
    return 'importation de votre stock, impression des reçus, flux de caisse';
  }

  if (locale === 'es') {
    if (isPharmacy) return 'control de fechas de vencimiento/lotes, venta por blíster o caja, formato de recibo';
    if (isGrocery) return 'escaneo de códigos de barras, conversión de caja a unidad, caja rápida sin internet';
    if (isElectronics) return 'seguimiento de IMEI/números de serie, garantías, pagos parciales';
    if (isFashion) return 'variantes de tallas/colores, combos, historial de clientes';
    if (isRestaurant) return 'toma rápida de pedidos, tickets, control de márgenes';
    if (isWholesale) return 'facturación B2B, cuentas por cobrar, precios al por mayor';
    return 'importación de tu inventario, impresión de recibos, flujo de caja';
  }

  if (locale === 'pt') {
    if (isPharmacy) return 'controle de validade/lotes, venda por cartela ou caixa, formato do recibo';
    if (isGrocery) return 'leitor de código de barras, conversão de caixa para unidade, caixa rápido offline';
    if (isElectronics) return 'controle de IMEI/número de série, garantia, pagamento parcelado';
    if (isFashion) return 'variações de tamanho/cor, kits, controle de clientes';
    if (isRestaurant) return 'pedidos rápidos, impressão de comandas, controle de custos';
    if (isWholesale) return 'faturas de atacado, contas a receber, tabelas de preço';
    return 'importação do seu estoque, impressão de recibos, fluxo do balcão';
  }

  if (locale === 'ar') {
    if (isPharmacy) return 'تتبع تواريخ الانتهاء والدفعات، البيع بالشريط أو العلبة، تنسيق الفاتورة';
    if (isGrocery) return 'قراءة الباركود، البيع بالكرتون والقطعة، العمل السريع بدون إنترنت';
    if (isElectronics) return 'تتبع الأرقام التسلسلية/IMEI، الدفعات الجزئية';
    if (isFashion) return 'المقاسات والألوان، متابعة طلبات العملاء';
    if (isWholesale) return 'فواتير الجملة، دفتر ديون العملاء';
    return 'استيراد قائمة المنتجات، طباعة الفواتير، ميزة معينة لمتجرك';
  }

  if (isPharmacy) return 'expiry/batch tracking, selling by blister vs box, receipt layout';
  if (isGrocery) return 'barcode scanning, carton-to-unit conversion, fast offline checkout';
  if (isElectronics) return 'IMEI/serial tracking, warranty receipts, split/credit payments';
  if (isFashion) return 'size/color variants, bundles, repeat-customer tracking';
  if (isRestaurant) return 'fast counter tickets, combos, daily margin tracking';
  if (isWholesale) return 'B2B invoices, customer credit ledgers, bulk tier pricing';
  return 'importing your stock list, thermal receipt printing, counter workflow';
}

/**
 * Pure anti-spam & behavioral eligibility gate shared across cron, manual runs, and tests.
 */
export function evaluateRescueEligibility(
  merchant: ActivationMerchant,
  nowMs = Date.now(),
): RescueEligibilityResult {
  if (merchant.marketingOptOut) {
    return { eligible: false, touchNumber: null, reason: 'Recipient opted out of marketing emails' };
  }
  if (
    merchant.userStatus === 'suspended' ||
    merchant.userStatus === 'deleted' ||
    merchant.userStatus === 'inactive'
  ) {
    return { eligible: false, touchNumber: null, reason: `Account status is ${merchant.userStatus}` };
  }
  if (!merchant.ownerEmail || !merchant.ownerEmail.includes('@')) {
    return { eligible: false, touchNumber: null, reason: 'No valid email address on file' };
  }
  if (merchant.stage === 'activated') {
    return { eligible: false, touchNumber: null, reason: 'Merchant already activated (5+ sales)' };
  }
  if (merchant.rescueTouchCount >= 2) {
    return { eligible: false, touchNumber: null, reason: 'Reached anti-spam cap (2 touches max)' };
  }
  if (merchant.hoursSinceSignup > 336) {
    return { eligible: false, touchNumber: null, reason: 'Signup older than 14-day autopilot window' };
  }

  const inactiveHrs =
    merchant.hoursSinceLastSeen !== null ? merchant.hoursSinceLastSeen : merchant.hoursSinceSignup;

  // Touch 1
  if (merchant.rescueTouchCount === 0) {
    if (merchant.intentTier === 'high_intent_dropoff' && inactiveHrs >= 10) {
      return {
        eligible: true,
        touchNumber: 1,
        reason: `High-intent drop-off (${formatUsageMinutesLabel(merchant.totalUsageSeconds)} spent, inactive ${inactiveHrs}h)`,
      };
    }
    if (
      (merchant.intentTier === 'first_sale_friction' || merchant.intentTier === 'catalog_stuck') &&
      inactiveHrs >= 16
    ) {
      return {
        eligible: true,
        touchNumber: 1,
        reason: `${merchant.intentTier.replace(/_/g, ' ')} (inactive ${inactiveHrs}h)`,
      };
    }
    if (merchant.intentTier === 'quick_bounce' && inactiveHrs >= 24 && merchant.hoursSinceSignup <= 168) {
      return {
        eligible: true,
        touchNumber: 1,
        reason: `Quick bounce after ${merchant.hoursSinceSignup}h (inactive ${inactiveHrs}h)`,
      };
    }
    return {
      eligible: false,
      touchNumber: null,
      reason: `Not yet due for Touch 1 (tier=${merchant.intentTier}, inactive=${inactiveHrs}h)`,
    };
  }

  // Touch 2 (only if Touch 1 was >= 72h ago AND merchant did NOT return AND still 0 sales)
  if (merchant.rescueTouchCount === 1) {
    if (merchant.salesCount > 0) {
      return { eligible: false, touchNumber: null, reason: 'Merchant already recorded a sale since signup' };
    }
    const lastRescueMs = merchant.lastRescuedAt ? Date.parse(merchant.lastRescuedAt) : 0;
    if (!lastRescueMs || Number.isNaN(lastRescueMs)) {
      return { eligible: false, touchNumber: null, reason: 'Missing Touch 1 timestamp' };
    }
    const hoursSinceTouch1 = (nowMs - lastRescueMs) / 3600000;
    if (hoursSinceTouch1 < 72) {
      return {
        eligible: false,
        touchNumber: null,
        reason: `Touch 2 cooldown active (${Math.round(hoursSinceTouch1)}h / 72h)`,
      };
    }
    const lastSeenMs = merchant.lastSeenAt ? Date.parse(merchant.lastSeenAt) : 0;
    if (lastSeenMs > lastRescueMs + 5 * 60 * 1000) {
      return {
        eligible: false,
        touchNumber: null,
        reason: 'Merchant logged back in after Touch 1 — stopping autopilot sequence',
      };
    }
    return {
      eligible: true,
      touchNumber: 2,
      reason: `No return ${Math.round(hoursSinceTouch1)}h after Touch 1 — eligible for custom-build follow-up`,
    };
  }

  return { eligible: false, touchNumber: null, reason: 'Not eligible' };
}

function localizedUnsubscribeCopy(locale: LocaleCode): { lead: string; action: string } {
  switch (locale) {
    case 'fr':
      return {
        lead: "Vous préférez ne plus recevoir ces messages personnels sur Zeneva ?",
        action: 'Se désabonner en un clic',
      };
    case 'es':
      return {
        lead: '¿Prefieres no recibir estos mensajes personales sobre Zeneva?',
        action: 'Cancelar suscripción',
      };
    case 'pt':
      return {
        lead: 'Prefere não receber estas mensagens pessoais sobre o Zeneva?',
        action: 'Cancelar inscrição',
      };
    case 'ar':
      return {
        lead: 'هل تفضل عدم استلام هذه الرسائل الشخصية حول Zeneva؟',
        action: 'إلغاء الاشتراك',
      };
    default:
      return {
        lead: 'Prefer not to receive personal check-ins about Zeneva?',
        action: 'Unsubscribe here',
      };
  }
}

export function renderFounderRescueEmailHtml(
  emailText: string,
  locale: LocaleCode,
  unsubscribeTid?: string | null,
): string {
  const dir = getLocaleDefinition(locale).dir;
  const paragraphs = String(emailText || '')
    .trim()
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(
      (p) =>
        `<p style="margin:0 0 14px 0;">${escapeHtml(p).replace(/\n/g, '<br/>')}</p>`,
    )
    .join('\n');

  const unsub = localizedUnsubscribeCopy(locale);
  const unsubFooter = unsubscribeTid
    ? `<div style="margin-top:26px;padding-top:14px;border-top:1px solid #e4e4e7;font-size:12px;color:#71717a;">
         ${escapeHtml(unsub.lead)} <a href="https://zeneva.space/api/unsubscribe?tid=${encodeURIComponent(unsubscribeTid)}" style="color:#71717a;text-decoration:underline;">${escapeHtml(unsub.action)}</a>.
       </div>`
    : '';

  return `<div dir="${dir}" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.65;color:#18181b;max-width:580px;">
${paragraphs}
${unsubFooter}
</div>`;
}

/**
 * High-craft deterministic multilingual rescue generator (zero template smell, zero Nigeria bias).
 * Used as instant fallback when LLM keys are unavailable or fail validation, and for deterministic tests.
 */
export function buildFallbackRescuePack(
  merchant: ActivationMerchant,
  touchNumber: 1 | 2 = 1,
): PersonalizedRescuePack {
  const locale = merchant.language || 'en';
  const langLabel = getLocaleDefinition(locale).nativeLabel;
  const firstName = cleanOwnerFirstName(merchant.ownerName, merchant.businessName);
  const biz = merchant.businessName;
  const cat = merchant.businessCategory || '';
  const usageMins = Math.floor((merchant.totalUsageSeconds || 0) / 60);
  const hasRealTime = usageMins >= 5;
  const platformName = merchant.platform || 'Zeneva';
  const workflowHint = getCategoryWorkflowHint(cat, locale);
  const currencyTag = merchant.currency || 'USD';
  const countryTag = merchant.country || '';
  const versionNote = merchant.isOutdatedVersion && merchant.appVersion;

  let subject = '';
  let emailText = '';
  let whatsappMessage = '';
  let angleSummary = '';

  if (locale === 'fr') {
    const greet = firstName ? `Bonjour ${firstName},` : 'Bonjour,';
    const catPhrase = cat ? `en ${cat}` : 'de boutique';
    if (touchNumber === 1) {
      subject = hasRealTime
        ? `Une petite question après vos ${usageMins} min sur Zeneva (${biz})`
        : `Une petite question sur ${biz} et Zeneva`;
      const opener = hasRealTime
        ? `Je suis Bello, le fondateur de Zeneva. J'ai vu que vous avez passé environ ${usageMins} minutes sur Zeneva (${platformName}) pour ${biz}${merchant.hoursSinceLastSeen ? `, puis que vous avez fait une pause il y a ${merchant.hoursSinceLastSeen}h` : ''}.`
        : `Je suis Bello, le fondateur de Zeneva. J'ai vu que vous venez de créer votre espace ${biz} sur Zeneva${countryTag ? ` (${countryTag})` : ''}.`;
      const ps = versionNote
        ? `\n\nP.S. J'ai vu que vous êtes sur la v${merchant.appVersion} — la v${AppConfig.version} est disponible avec une synchronisation hors ligne plus rapide et des reçus améliorés.`
        : '';
      emailText = `${greet}

${opener}

En général, quand un propriétaire ${catPhrase} prend le temps de tester l'application et s'arrête avant d'enregistrer ses ventes, c'est qu'il manquait un détail précis pour son quotidien (${workflowHint}, ou configuration en ${currencyTag}).

Quelle est la chose précise qui vous a manqué ou bloqué ? Répondez simplement à cet e-mail — si c'est déjà disponible je vous aide à le configurer aujourd'hui, et si Zeneva ne l'a pas encore, je peux bâtir un flux sur mesure pour ${biz}.${ps}

Bien à vous,
Bello Imam
Fondateur, Zeneva`;

      whatsappMessage = `${firstName ? `Bonjour ${firstName}` : 'Bonjour'} ! Ici Bello, fondateur de Zeneva. ${hasRealTime ? `J'ai vu que vous avez passé ${usageMins} min sur Zeneva pour ${biz}` : `J'ai vu votre inscription pour ${biz} sur Zeneva`}${countryTag ? ` (${countryTag} · ${currencyTag})` : ''}. Est-ce qu'il manquait une fonctionnalité précise pour votre activité (${workflowHint}) ? Dites-moi ce dont vous avez besoin — je peux vous aider à le configurer aujourd'hui ou créer une solution sur mesure pour votre boutique.`;
      angleSummary = `FR Touch 1: ${hasRealTime ? `${usageMins}m investment` : 'early signup'} + ${cat || 'retail'} custom-workflow offer (${currencyTag})`;
    } else {
      subject = `Re: ${biz} — une fonctionnalité manquante sur Zeneva ?`;
      emailText = `${greet}

Je vous relance très brièvement au sujet de ${biz}.

Si vous avez arrêté d'utiliser Zeneva parce qu'il manquait 1 ou 2 outils précis pour gérer votre activité${cat ? ` (${cat})` : ''} en ${currencyTag}, répondez-moi simplement avec ce dont vous avez besoin. Je construis actuellement des configurations et logiciels sur mesure pour quelques boutiques partenaires et j'aimerais l'adapter à ${biz}.

Bien à vous,
Bello Imam
Fondateur, Zeneva`;

      whatsappMessage = `${firstName ? `Bonjour ${firstName}` : 'Bonjour'}, petit suivi rapide pour ${biz} — s'il manquait 1 ou 2 fonctions clés dans Zeneva pour votre façon de travailler, dites-le-moi ici. Je peux vous préparer un flux personnalisé directement pour votre boutique.`;
      angleSummary = `FR Touch 2: Ultra-short custom-software offer (${currencyTag})`;
    }
  } else if (locale === 'es') {
    const greet = firstName ? `Hola ${firstName},` : 'Hola,';
    if (touchNumber === 1) {
      subject = hasRealTime
        ? `Una pregunta rápida tras tus ${usageMins} min en Zeneva (${biz})`
        : `Una pregunta rápida sobre ${biz} y Zeneva`;
      const opener = hasRealTime
        ? `Soy Bello, fundador de Zeneva. Vi que dedicaste unos ${usageMins} minutos a explorar Zeneva (${platformName}) para ${biz}${merchant.hoursSinceLastSeen ? ` y luego hiciste una pausa hace ${merchant.hoursSinceLastSeen}h` : ''}.`
        : `Soy Bello, fundador de Zeneva. Vi que acabas de configurar ${biz} en Zeneva${countryTag ? ` (${countryTag})` : ''}.`;
      const ps = versionNote
        ? `\n\nP.D. Vi que usas la v${merchant.appVersion} — ya salió la v${AppConfig.version} con sincronización sin conexión más rápida.`
        : '';
      emailText = `${greet}

${opener}

Cuando un dueño de negocio${cat ? ` en ${cat}` : ''} invierte tiempo real y se detiene antes de registrar ventas, casi siempre falta un detalle puntual para su operación diaria (${workflowHint}, o precios en ${currencyTag}).

¿Qué fue exactamente lo que faltó o te frenó? Solo responde a este correo — si ya existe te ayudo a configurarlo hoy mismo, y si aún no lo tenemos, puedo construir un flujo a medida para ${biz}.${ps}

Un saludo,
Bello Imam
Fundador, Zeneva`;

      whatsappMessage = `${firstName ? `¡Hola ${firstName}!` : '¡Hola!'} Soy Bello, fundador de Zeneva. ${hasRealTime ? `Vi que pasaste ${usageMins} min probando Zeneva para ${biz}` : `Vi tu cuenta de ${biz} en Zeneva`}. ¿Faltó alguna función clave para tu tienda (${workflowHint})? Cuéntame qué necesitas y te ayudo a configurarlo hoy o lo construimos a medida para tu negocio.`;
      angleSummary = `ES Touch 1: ${hasRealTime ? `${usageMins}m investment` : 'early signup'} + custom-workflow offer (${currencyTag})`;
    } else {
      subject = `Re: ${biz} — ¿faltó alguna función en Zeneva?`;
      emailText = `${greet}

Solo un seguimiento breve sobre ${biz}.

Si dejaste de usar Zeneva porque faltaban 1 o 2 funciones específicas para tu operación en ${currencyTag}, responde con lo que necesitas. Estoy creando configuraciones a medida para varios negocios ahora mismo y me encantaría adaptarlo a ${biz}.

Un saludo,
Bello Imam
Fundador, Zeneva`;
      whatsappMessage = `${firstName ? `Hola ${firstName},` : 'Hola,'} seguimiento rápido sobre ${biz}: si Zeneva no tenía 1 o 2 funciones clave para tu tienda, dime cuáles son y podemos armar un flujo a medida para ti.`;
      angleSummary = `ES Touch 2: Short custom-software offer (${currencyTag})`;
    }
  } else if (locale === 'pt') {
    const greet = firstName ? `Olá ${firstName},` : 'Olá,';
    if (touchNumber === 1) {
      subject = hasRealTime
        ? `Uma pergunta rápida após seus ${usageMins} min no Zeneva (${biz})`
        : `Uma pergunta rápida sobre ${biz} e o Zeneva`;
      const opener = hasRealTime
        ? `Sou Bello, fundador do Zeneva. Vi que você passou cerca de ${usageMins} minutos explorando o Zeneva (${platformName}) para ${biz}.`
        : `Sou Bello, fundador do Zeneva. Vi que você criou a conta da ${biz} no Zeneva.`;
      const ps = versionNote
        ? `\n\nP.S. Notei que você está na v${merchant.appVersion} — a v${AppConfig.version} já está disponível com sincronização offline mais rápida.`
        : '';
      emailText = `${greet}

${opener}

Quando um lojista${cat ? ` de ${cat}` : ''} investe tempo no sistema e pausa antes de registrar vendas, quase sempre faltou um detalhe específico do dia a dia (${workflowHint}, ou ajustes em ${currencyTag}).

O que exatamente faltou ou travou para você? Basta responder a este e-mail — se já existir eu configuro com você hoje, e se ainda não existir, posso construir um fluxo sob medida para a ${biz}.${ps}

Abraço,
Bello Imam
Fundador, Zeneva`;
      whatsappMessage = `${firstName ? `Olá ${firstName}!` : 'Olá!'} Aqui é o Bello, fundador do Zeneva. ${hasRealTime ? `Vi que você passou ${usageMins} min no Zeneva com a ${biz}` : `Vi seu cadastro da ${biz} no Zeneva`}. Faltou alguma função específica (${workflowHint})? Me diga o que precisa que eu configuro hoje ou construo sob medida para sua loja.`;
      angleSummary = `PT Touch 1: ${hasRealTime ? `${usageMins}m investment` : 'early signup'} + custom-workflow offer (${currencyTag})`;
    } else {
      subject = `Re: ${biz} — faltou algum recurso no Zeneva?`;
      emailText = `${greet}

Passando rapidinho sobre a ${biz}.

Se você pausou o Zeneva porque faltavam 1 ou 2 recursos específicos para sua loja em ${currencyTag}, me responda contando o que precisa. Estou criando fluxos sob medida para alguns lojistas parceiros e posso adaptar para a ${biz}.

Abraço,
Bello Imam
Fundador, Zeneva`;
      whatsappMessage = `${firstName ? `Olá ${firstName},` : 'Olá,'} retorno rápido sobre a ${biz}: se faltou 1 ou 2 recursos no Zeneva para o seu balcão, me conta aqui — posso criar um fluxo sob medida para sua loja.`;
      angleSummary = `PT Touch 2: Short custom-software offer (${currencyTag})`;
    }
  } else if (locale === 'ar') {
    const greet = firstName ? `مرحباً ${firstName}،` : 'مرحباً،';
    if (touchNumber === 1) {
      subject = `سؤال سريع حول ${biz} وتجربتك مع Zeneva`;
      const opener = hasRealTime
        ? `أنا بيلو، مؤسس Zeneva. لاحظت أنك قضيت حوالي ${usageMins} دقيقة في تجربة Zeneva لمتجر ${biz}.`
        : `أنا بيلو، مؤسس Zeneva. لاحظت أنك أنشأت حساب ${biz} مؤخراً على Zeneva.`;
      emailText = `${greet}

${opener}

غالباً عندما يقضي صاحب متجر وقتاً في تجربة النظام ثم يتوقف قبل تسجيل المبيعات، يكون هناك تفصيل محدد ناقص يناسب طريقة عمل متجره (${workflowHint} أو العمل بعملة ${currencyTag}).

ما هي الميزة المحددة التي كانت ناقصة أو أوقفتك؟ رد على هذه الرسالة وسأساعدك في إعدادها اليوم — أو يمكنني بناء ميزة مخصصة تناسب ${biz} تماماً.

تحياتي،
Bello Imam
مؤسس Zeneva`;
      whatsappMessage = `${firstName ? `مرحباً ${firstName}` : 'مرحباً'}! أنا بيلو مؤسس Zeneva. لاحظت تجربتك لـ Zeneva لمتجر ${biz}. هل كانت هناك ميزة ناقصة تحتاجها لمتجرك (${workflowHint})؟ أخبرني وسأساعدك في إعدادها اليوم أو بناء حل مخصص لك.`;
      angleSummary = `AR Touch 1: ${hasRealTime ? `${usageMins}m investment` : 'early signup'} + custom-workflow offer (${currencyTag})`;
    } else {
      subject = `متابعة سريعة لمتجر ${biz}`;
      emailText = `${greet}

متابعة سريعة بخصوص ${biz} — إذا توقفت عن استخدام Zeneva بسبب نقص ميزة أو ميزتين أساسيتين لمتجرك، رد هنا وأخبرني بما تحتاجه وسأبني لك إعداداً مخصصاً يناسب عملك.

تحياتي،
Bello Imam
مؤسس Zeneva`;
      whatsappMessage = `${firstName ? `مرحباً ${firstName}،` : 'مرحباً،'} متابعة سريعة بخصوص ${biz}: إذا كانت هناك ميزة ناقصة في Zeneva أوقفتك، أخبرني بها ويمكنني تخصيصها لمتجرك مباشرة.`;
      angleSummary = `AR Touch 2: Short custom-software offer (${currencyTag})`;
    }
  } else {
    // English (default)
    const greet = firstName ? `Hi ${firstName},` : 'Hi there,';
    const catPhrase = cat ? `${cat} ` : 'store ';
    if (touchNumber === 1) {
      subject = hasRealTime
        ? `Quick question after your ${usageMins} mins in Zeneva (${biz})`
        : `Quick question about ${biz} on Zeneva`;
      const opener = hasRealTime
        ? `I'm Bello, the founder of Zeneva. I saw you spent about ${usageMins} minutes exploring Zeneva (${platformName}) for ${biz}${merchant.hoursSinceLastSeen ? ` and then paused about ${merchant.hoursSinceLastSeen}h ago` : ''}.`
        : `I'm Bello, the founder of Zeneva. I saw you just set up ${biz} on Zeneva${countryTag ? ` (${countryTag})` : ''}.`;
      const ps = versionNote
        ? `\n\nP.S. I also noticed you're on v${merchant.appVersion} — v${AppConfig.version} is out now with faster offline sync and cleaner receipts.`
        : '';
      emailText = `${greet}

${opener}

Usually when a ${catPhrase}owner puts real time into setting up and pauses before ringing up sales, it means one specific thing was missing for how their counter works (${workflowHint}, or pricing/receipts in ${currencyTag}).

What was the one thing that felt missing or got in the way? Just hit reply — if it's already in Zeneva I'll set it up with you today, and if Zeneva doesn't have it yet, I can build a custom workflow tailored specifically for ${biz}.${ps}

Best,
Bello Imam
Founder, Zeneva`;

      whatsappMessage = `${firstName ? `Hi ${firstName}` : 'Hi'}! Bello here, founder of Zeneva. ${hasRealTime ? `Saw you spent ${usageMins} mins exploring Zeneva for ${biz}` : `Saw you just set up ${biz} on Zeneva`}${countryTag ? ` (${countryTag} · ${currencyTag})` : ''}. Was there one specific feature missing for your ${cat ? cat.toLowerCase() : 'store'} workflow (${workflowHint})? Reply with what you needed — I can help set it up today or build a custom workflow for your store.`;
      angleSummary = `EN Touch 1: ${hasRealTime ? `${usageMins}m investment` : 'early signup'} + ${cat || 'retail'} custom-workflow offer (${currencyTag})`;
    } else {
      subject = `Re: ${biz} — missing something in Zeneva?`;
      emailText = `${greet}

Quick follow-up on ${biz}.

If you stopped using Zeneva because it was missing 1–2 specific features for how you run your ${catPhrase}business in ${currencyTag}, hit reply and tell me what they are. I'm building tailored custom workflows for a handful of early store partners right now and would love to build around ${biz}.

Best,
Bello Imam
Founder, Zeneva`;

      whatsappMessage = `${firstName ? `Hi ${firstName},` : 'Hi,'} quick follow-up on ${biz} — if Zeneva was missing 1–2 specific features for how your store runs, tell me what they are. I'm building tailored custom setups for early store partners and can build it around your workflow.`;
      angleSummary = `EN Touch 2: Short custom-software follow-up (${currencyTag})`;
    }
  }

  return {
    touchNumber,
    language: locale,
    languageLabel: langLabel,
    subject,
    emailText,
    emailHtml: renderFounderRescueEmailHtml(emailText, locale, null),
    whatsappMessage,
    angleSummary,
    provider: 'deterministic_multilingual',
    model: 'template_v1',
    usedFallback: true,
  };
}

/**
 * Generates a hyper-personalized, natively localized Email + WhatsApp rescue pair for a dropped-off merchant
 * using Cerebras/Groq fast LLM with automatic guardrail checks and native multilingual fallback.
 */
export async function generatePersonalizedRescuePack(
  merchant: ActivationMerchant,
  options?: { touchNumber?: 1 | 2; skipLlm?: boolean },
): Promise<PersonalizedRescuePack> {
  const touchNumber: 1 | 2 =
    options?.touchNumber || (merchant.rescueTouchCount >= 1 ? 2 : 1);
  const fallback = buildFallbackRescuePack(merchant, touchNumber);

  if (options?.skipLlm) {
    return fallback;
  }

  const locale = merchant.language || 'en';
  const langDef = getLocaleDefinition(locale);
  const usageMins = Math.floor((merchant.totalUsageSeconds || 0) / 60);
  const isNg = isMerchantNigerian(merchant);
  const firstName = cleanOwnerFirstName(merchant.ownerName, merchant.businessName);
  const workflowHint = getCategoryWorkflowHint(merchant.businessCategory, locale);

  const system = `You are Bello Imam, the hands-on founder of Zeneva (a local-first POS & retail operating system).
Write a warm, deeply personal, plain-text 1-on-1 follow-up email AND a short WhatsApp message to a real store owner who signed up for Zeneva, spent time inside the app, and paused before activating.

CRITICAL RULES:
1. LANGUAGE: Write 100% of "subject", "emailText", and "whatsappMessage" natively in ${langDef.label} (${langDef.nativeLabel}, locale "${locale}"). Never mix languages.
2. GEOGRAPHY & CURRENCY ACCURACY: ${isNg ? 'This store is in Nigeria (NGN).' : `This store is NOT in Nigeria (${merchant.country || 'International'}, currency ${merchant.currency}). NEVER mention Nigeria, Naira, NGN, Lagos, or "Nigerian bank transfer".`}
3. HYPER-PERSONALIZED FOUNDER TONE:
   - Sound like a real human founder typing a quick personal note — NO corporate SaaS clichés, NO "I hope this email finds you well", NO markdown bullets, NO exclamation-mark spam, NO emojis in the email.
   - Reference their REAL behavior naturally (e.g., their business name, store category, actual time spent if >= 5 mins, platform, or what page/stage they paused on).
   - Include the Founder Custom-Build Hook: explain honestly that when a ${merchant.businessCategory || 'retail'} owner invests time and stops, it usually means 1 specific feature was missing for how their store actually runs — invite them to reply with what was missing, and offer to either set it up with them today OR build a custom workflow tailored specifically for ${merchant.businessName}.
   - ${merchant.isOutdatedVersion && merchant.appVersion && touchNumber === 1 ? `Include a brief, natural 1-line P.S. mentioning they are on v${merchant.appVersion} and v${AppConfig.version} is out with faster offline sync & cleaner receipts.` : 'Do not mention app versions.'}
   - ${touchNumber === 2 ? 'TOUCH 2 RULE: Keep emailText ultra-short (3–4 short lines max). Focus directly on: "If Zeneva was missing 1–2 things for your store, reply and tell me — I build custom workflows for early partners."' : 'TOUCH 1 RULE: Keep emailText concise (90–145 words max, 3–4 short paragraphs).'}
   - Sign off simply as "Bello Imam" / "Founder, Zeneva" (localized naturally).
   - Keep whatsappMessage conversational, warm, and short (2–3 sentences, under 320 characters).

Return strict JSON ONLY with keys:
{
  "subject": string,
  "emailText": string,
  "whatsappMessage": string,
  "angleSummary": string
}`;

  const userPayload = {
    touchNumber,
    targetLanguage: `${langDef.label} (${langDef.nativeLabel})`,
    businessName: merchant.businessName,
    businessCategory: merchant.businessCategory || 'Retail Store',
    ownerFirstName: firstName || null,
    country: merchant.country || null,
    state: merchant.state || null,
    currency: merchant.currency,
    totalUsageMinutes: usageMins,
    totalUsageFormatted: formatUsageMinutesLabel(merchant.totalUsageSeconds),
    hoursSinceSignup: merchant.hoursSinceSignup,
    hoursSinceLastSeen: merchant.hoursSinceLastSeen,
    productsCount: merchant.productsCount,
    salesCount: merchant.salesCount,
    lastPage: merchant.lastPage,
    topPages: merchant.topPages.map((p) => p.page),
    platform: merchant.platform,
    appVersion: merchant.appVersion,
    latestAppVersion: AppConfig.version,
    isOutdatedVersion: merchant.isOutdatedVersion,
    intentTier: merchant.intentTier,
    categoryWorkflowHint: workflowHint,
  };

  try {
    const res = await fastJsonCompletion<{
      subject?: string;
      emailText?: string;
      whatsappMessage?: string;
      angleSummary?: string;
    }>({
      system,
      user: JSON.stringify(userPayload),
      temperature: 0.45,
      maxTokens: 700,
      timeoutMs: 9000,
      jsonMode: true,
    });

    if (!res.ok || !res.parsed) {
      return fallback;
    }

    const subject = String(res.parsed.subject || '').trim();
    const emailText = String(res.parsed.emailText || '').trim();
    const whatsappMessage = String(res.parsed.whatsappMessage || '').trim();
    const angleSummary = String(res.parsed.angleSummary || fallback.angleSummary).trim();

    if (subject.length < 6 || emailText.length < 60 || whatsappMessage.length < 30) {
      return fallback;
    }

    // Hard geography guardrail: never leak Nigeria/Naira references to non-Nigerian merchants
    if (!isNg) {
      const combined = `${subject} ${emailText} ${whatsappMessage}`;
      if (/\bnigeria\b|\bnigerian\b|\bnaira\b|₦/i.test(combined)) {
        return fallback;
      }
    }

    return {
      touchNumber,
      language: locale,
      languageLabel: langDef.nativeLabel,
      subject,
      emailText,
      emailHtml: renderFounderRescueEmailHtml(emailText, locale, null),
      whatsappMessage,
      angleSummary,
      provider: res.provider || 'fast_llm',
      model: res.model || 'unknown',
      usedFallback: false,
    };
  } catch {
    return fallback;
  }
}

/**
 * Dispatches a personalized rescue email (honoring opt-out & suppression lists) and queues
 * the matching localized WhatsApp draft onto the business's `gtmLifecycle.whatsappRescueQueue`.
 */
export async function dispatchMerchantRescue(
  merchant: ActivationMerchant,
  options?: {
    touchNumber?: 1 | 2;
    sendEmailNow?: boolean;
    queueWhatsApp?: boolean;
    skipLlm?: boolean;
    customSubject?: string;
    customEmailText?: string;
    customWhatsAppMessage?: string;
    trigger?: 'cron' | 'manual';
  },
): Promise<DispatchMerchantRescueResult> {
  const sendEmailNow = options?.sendEmailNow !== false;
  const queueWhatsApp = options?.queueWhatsApp !== false;
  const trigger = options?.trigger || 'manual';
  const to = String(merchant.ownerEmail || '').trim().toLowerCase();

  if (sendEmailNow) {
    if (merchant.marketingOptOut) {
      return {
        success: false,
        emailSent: false,
        whatsappQueued: false,
        skippedReason: 'User opted out (marketingOptOut: true)',
      };
    }
    if (!to.includes('@')) {
      return {
        success: false,
        emailSent: false,
        whatsappQueued: false,
        error: 'Merchant has no valid email address.',
      };
    }
    const suppressed = await isEmailSuppressed(to);
    if (suppressed) {
      return {
        success: false,
        emailSent: false,
        whatsappQueued: false,
        skippedReason: 'Address is on global email_suppressions list',
      };
    }
  }

  const touchNumber: 1 | 2 =
    options?.touchNumber || (merchant.rescueTouchCount >= 1 ? 2 : 1);

  const generatedPack =
    options?.customSubject && options?.customEmailText
      ? {
          touchNumber,
          language: merchant.language,
          languageLabel: merchant.languageLabel,
          subject: options.customSubject.trim(),
          emailText: options.customEmailText.trim(),
          emailHtml: renderFounderRescueEmailHtml(options.customEmailText.trim(), merchant.language, null),
          whatsappMessage:
            (options.customWhatsAppMessage || '').trim() ||
            buildFallbackRescuePack(merchant, touchNumber).whatsappMessage,
          angleSummary: 'Custom edited founder rescue',
          provider: 'manual_edit',
          model: 'human',
          usedFallback: false,
        }
      : await generatePersonalizedRescuePack(merchant, {
          touchNumber,
          skipLlm: options?.skipLlm,
        });

  const nowIso = new Date().toISOString();
  const tid = randomUUID();
  const finalHtml = renderFounderRescueEmailHtml(
    generatedPack.emailText,
    generatedPack.language,
    tid,
  );
  const founderReplyTo =
    process.env.FOUNDER_ALERT_EMAIL ||
    process.env.WORK_EMAIL_USER ||
    process.env.GMAIL_USER ||
    'info@zeneva.space';

  let emailSent = false;
  let emailProvider = generatedPack.provider;
  let emailError: string | undefined;

  if (sendEmailNow) {
    // Write unsubscribe token doc first so the unsubscribe link works the instant the email lands
    if (adminFirestore) {
      await adminFirestore
        .collection('follow_up_logs')
        .doc(tid)
        .set({
          sentTo: to,
          businessId: merchant.businessId,
          businessName: merchant.businessName,
          source: 'merchant_rescue',
          trigger,
          touchNumber,
          language: generatedPack.language,
          subject: generatedPack.subject,
          sentAt: nowIso,
        })
        .catch(() => {});
    }

    const res = await sendEmail({
      to,
      subject: generatedPack.subject,
      html: finalHtml,
      text: generatedPack.emailText,
      fromName: 'Bello Imam (Zeneva)',
      replyTo: founderReplyTo,
    });

    emailSent = res.success;
    emailProvider = res.provider;
    emailError = res.error;

    if (!res.success) {
      return {
        success: false,
        emailSent: false,
        whatsappQueued: false,
        pack: { ...generatedPack, emailHtml: finalHtml },
        provider: res.provider,
        error: res.error || 'Email delivery failed',
      };
    }

    if (adminFirestore) {
      await adminFirestore
        .collection('admin_lifecycle_emails')
        .add({
          stage: 'activate_rescue',
          trigger,
          touchNumber,
          businessId: merchant.businessId,
          businessName: merchant.businessName,
          businessCategory: merchant.businessCategory,
          country: merchant.country,
          currency: merchant.currency,
          language: generatedPack.language,
          intentTier: merchant.intentTier,
          intentScore: merchant.intentScore,
          usageSeconds: merchant.totalUsageSeconds,
          email: to,
          subject: generatedPack.subject,
          sentAt: nowIso,
          provider: res.provider,
          messageId: res.messageId || null,
          unsubscribeTid: tid,
        })
        .catch(() => {});
    }
  }

  let whatsappQueued = false;
  const waQueueObj: WhatsAppRescueQueueItem | null =
    queueWhatsApp && merchant.ownerPhone
      ? {
          status: 'queued',
          phone: merchant.ownerPhone,
          message: generatedPack.whatsappMessage,
          language: generatedPack.language,
          touchNumber,
          queuedAt: nowIso,
          sentAt: null,
        }
      : null;

  if (waQueueObj) whatsappQueued = true;

  if (adminFirestore && merchant.businessId) {
    const nextTouchCount = Math.max(merchant.rescueTouchCount, touchNumber);
    const lifecycleUpdate: Record<string, any> = {
      rescueTouchCount: nextTouchCount,
      lastRescueTouchAt: nowIso,
      lastActivationNudgeAt: nowIso,
      lastRescueLanguage: generatedPack.language,
      lastRescueSubject: generatedPack.subject,
      lastRescueTrigger: trigger,
      ...(touchNumber === 1 ? { lastRescueTouch1At: nowIso } : { lastRescueTouch2At: nowIso }),
      ...(waQueueObj ? { whatsappRescueQueue: waQueueObj } : {}),
    };

    await adminFirestore
      .collection('businessInstances')
      .doc(merchant.businessId)
      .set({ gtmLifecycle: lifecycleUpdate }, { merge: true })
      .catch(() => {});
  }

  await logZenGtmActivity({
    type: 'send',
    campaignId: 'merchant_rescue',
    summary: `[RESCUE T${touchNumber} · ${generatedPack.language.toUpperCase()}] ${merchant.businessName} (${formatUsageMinutesLabel(merchant.totalUsageSeconds)})`,
    detail: `${to}${whatsappQueued ? ' + WA queued' : ''}`,
  });

  return {
    success: true,
    emailSent,
    whatsappQueued,
    pack: { ...generatedPack, emailHtml: finalHtml },
    provider: emailProvider,
    error: emailError,
  };
}

/**
 * Updates a merchant's queued WhatsApp rescue status after 1-click USB ADB send or wa.me dispatch.
 */
export async function markMerchantWhatsAppRescueStatus(
  businessId: string,
  status: 'sent' | 'skipped',
  detail?: string,
): Promise<void> {
  if (!adminFirestore || !businessId) return;
  const nowIso = new Date().toISOString();
  await adminFirestore
    .collection('businessInstances')
    .doc(businessId)
    .set(
      {
        gtmLifecycle: {
          whatsappRescueQueue: {
            status,
            sentAt: status === 'sent' ? nowIso : null,
            detail: detail || null,
          },
        },
      },
      { merge: true },
    )
    .catch(() => {});
}

/**
 * Automated daily drop-off rescue autopilot pass.
 * Finds highest-intent dropped-off signups, respects anti-spam + opt-out + time budget,
 * auto-sends native localized founder emails, queues WhatsApp drafts for 1-click USB ADB/wa.me send,
 * and alerts the founder whenever high-intent drop-offs (10m+ usage) are rescued.
 */
export async function runAutopilotMerchantRescue(options?: {
  maxSends?: number;
  dryRun?: boolean;
  trigger?: 'cron' | 'manual';
  timeBudgetMs?: number;
}): Promise<AutopilotRescueRunResult> {
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const trigger = options?.trigger || 'cron';
  const dryRun = Boolean(options?.dryRun);
  const maxSends = Math.max(1, Math.min(25, Number(options?.maxSends || 12)));
  const deadlineMs = startedMs + Math.max(10_000, Math.min(50_000, Number(options?.timeBudgetMs || 44_000)));

  const snapshot = await getFullLifecycleSnapshot(true);
  const items: AutopilotRescueRunItem[] = [];
  const highIntentRescuedList: Array<{ merchant: ActivationMerchant; subject: string; touchNumber: 1 | 2 }> = [];

  let eligibleCount = 0;
  let sentCount = 0;
  let whatsappQueuedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  let stoppedByTimeBudget = false;

  for (const merchant of snapshot.activation) {
    const check = evaluateRescueEligibility(merchant, Date.now());
    if (!check.eligible || !check.touchNumber) {
      continue;
    }
    eligibleCount++;

    if (sentCount >= maxSends) {
      break;
    }
    if (Date.now() > deadlineMs) {
      stoppedByTimeBudget = true;
      break;
    }

    if (dryRun) {
      const preview = buildFallbackRescuePack(merchant, check.touchNumber);
      items.push({
        businessId: merchant.businessId,
        businessName: merchant.businessName,
        email: merchant.ownerEmail,
        language: merchant.language,
        intentTier: merchant.intentTier,
        intentScore: merchant.intentScore,
        usageSeconds: merchant.totalUsageSeconds,
        touchNumber: check.touchNumber,
        status: 'dry_run',
        whatsappQueued: Boolean(merchant.ownerPhone),
        subject: preview.subject,
        reason: check.reason,
      });
      sentCount++;
      if (merchant.ownerPhone) whatsappQueuedCount++;
      continue;
    }

    const res = await dispatchMerchantRescue(merchant, {
      touchNumber: check.touchNumber,
      sendEmailNow: true,
      queueWhatsApp: true,
      trigger,
    });

    if (res.skippedReason) {
      skippedCount++;
      items.push({
        businessId: merchant.businessId,
        businessName: merchant.businessName,
        email: merchant.ownerEmail,
        language: merchant.language,
        intentTier: merchant.intentTier,
        intentScore: merchant.intentScore,
        usageSeconds: merchant.totalUsageSeconds,
        touchNumber: check.touchNumber,
        status: 'skipped',
        whatsappQueued: false,
        reason: res.skippedReason,
      });
      continue;
    }

    if (!res.success) {
      failedCount++;
      items.push({
        businessId: merchant.businessId,
        businessName: merchant.businessName,
        email: merchant.ownerEmail,
        language: merchant.language,
        intentTier: merchant.intentTier,
        intentScore: merchant.intentScore,
        usageSeconds: merchant.totalUsageSeconds,
        touchNumber: check.touchNumber,
        status: 'failed',
        whatsappQueued: false,
        reason: res.error || 'Dispatch failed',
      });
      continue;
    }

    sentCount++;
    if (res.whatsappQueued) whatsappQueuedCount++;
    if (merchant.intentTier === 'high_intent_dropoff') {
      highIntentRescuedList.push({
        merchant,
        subject: res.pack?.subject || '',
        touchNumber: check.touchNumber,
      });
    }

    items.push({
      businessId: merchant.businessId,
      businessName: merchant.businessName,
      email: merchant.ownerEmail,
      language: res.pack?.language || merchant.language,
      intentTier: merchant.intentTier,
      intentScore: merchant.intentScore,
      usageSeconds: merchant.totalUsageSeconds,
      touchNumber: check.touchNumber,
      status: 'sent',
      whatsappQueued: res.whatsappQueued,
      subject: res.pack?.subject,
      reason: check.reason,
    });
  }

  // Send 1 concise founder digest alert if any high-intent drop-offs (>=10m usage) were auto-rescued
  if (!dryRun && highIntentRescuedList.length > 0) {
    const dayKey = startedAt.slice(0, 10);
    const lines = highIntentRescuedList
      .slice(0, 6)
      .map(
        (h) =>
          `• ${h.merchant.businessName} (${h.merchant.businessCategory || 'Store'}, ${h.merchant.country || 'Global'} / ${h.merchant.currency}, ${h.merchant.language.toUpperCase()}) — ${formatUsageMinutesLabel(h.merchant.totalUsageSeconds)} spent, T${h.touchNumber} sent${h.merchant.ownerPhone ? ' + WhatsApp queued' : ''}`,
      )
      .join('\n');

    await sendFounderHotAlert({
      alertKey: `merchant_rescue_digest_${dayKey}_${highIntentRescuedList.length}`,
      title: `Auto-Rescued ${highIntentRescuedList.length} High-Intent Drop-Off${highIntentRescuedList.length > 1 ? 's' : ''}`,
      company: highIntentRescuedList[0].merchant.businessName,
      contactEmail: highIntentRescuedList[0].merchant.ownerEmail,
      detail: `${sentCount} localized emails sent, ${whatsappQueuedCount} WhatsApp drafts queued in Stage 02 Activate.`,
      suggestedReply: lines,
    }).catch(() => {});
  }

  const finishedAt = new Date().toISOString();

  if (!dryRun && adminFirestore) {
    await adminFirestore
      .collection('admin_merchant_rescue_runs')
      .add({
        startedAt,
        finishedAt,
        trigger,
        evaluated: snapshot.activation.length,
        eligible: eligibleCount,
        sent: sentCount,
        whatsappQueued: whatsappQueuedCount,
        skipped: skippedCount,
        failed: failedCount,
        highIntentRescued: highIntentRescuedList.length,
        stoppedByTimeBudget,
      })
      .catch(() => {});
  }

  return {
    startedAt,
    finishedAt,
    trigger,
    dryRun,
    evaluated: snapshot.activation.length,
    eligible: eligibleCount,
    sent: sentCount,
    whatsappQueued: whatsappQueuedCount,
    skipped: skippedCount,
    failed: failedCount,
    highIntentRescued: highIntentRescuedList.length,
    stoppedByTimeBudget,
    items,
  };
}

