import { formatDate, formatMoney, type ProformaLanguage } from '@ananda-agents/shared';
import type { OrderRecord } from './order-rows';

// Customer-facing e-mails in the proforma's language (EN, BG or HE), independent of the Broker's UI language.

export function proformaEmail(o: OrderRecord, customerName: string, agentName: string): { subject: string; text: string } {
  const money = formatMoney(o.totalCents, o.language);
  const valid = formatDate(o.validUntil, o.language, { year: true });
  const hold = formatDate(o.holdUntil, o.language, { year: true });
  if (o.language === 'he') {
    return {
      subject: `ANANDA פרופורמה ${o.number} – ${money}`,
      text: `שלום,\n\nמצורפת חשבונית פרופורמה ${o.number} עבור ${customerName}, על סך ${money}.\nהיא בתוקף עד ${valid}. המלאי שלכם שמור עד ${hold} והמשלוח יוצא לאחר קבלת התשלום.\n\nנא לציין ${o.number} כאסמכתא להעברה.\n\nבברכה,\n${agentName}\nANANDA`,
    };
  }
  if (o.language === 'bg') {
    return {
      subject: `Проформа ${o.number} от ANANDA – ${money}`,
      text: `Здравейте,\n\nПрилагаме проформа фактура ${o.number} за ${customerName} на стойност ${money}.\nПроформата е валидна до ${valid}. Стоката е запазена до ${hold} и се изпраща след получаване на плащането.\n\nМоля, посочете ${o.number} като основание за превода.\n\nПоздрави,\n${agentName}\nANANDA`,
    };
  }
  return {
    subject: `ANANDA proforma ${o.number} – ${money}`,
    text: `Hello,\n\nPlease find attached proforma ${o.number} for ${customerName}, total ${money}.\nIt is valid until ${valid}. Your stock is held until ${hold} and ships once we receive payment.\n\nPlease quote ${o.number} as the payment reference.\n\nBest regards,\n${agentName}\nANANDA`,
  };
}

export function reminderDraft(o: OrderRecord, lang: ProformaLanguage, daysLate: number, agentName: string): { subject: string; body: string } {
  // Partly paid: ask for what's still owed.
  const money = formatMoney(Math.max(0, o.totalCents - o.paidCents), lang);
  const due = formatDate(o.dueDate, lang, { year: true });
  if (lang === 'he') {
    return {
      subject: `תזכורת: פרופורמה ${o.number} – ${money}`,
      body: `שלום,\n\nמועד התשלום של פרופורמה ${o.number} על סך ${money} היה ${due}${daysLate > 0 ? ` והיא באיחור של ${daysLate === 1 ? 'יום אחד' : `${daysLate} ימים`}` : ''}. התשלום עדיין לא התקבל אצלנו.\n\nנא להעביר את הסכום עם ${o.number} כאסמכתא. אם כבר שילמתם, אפשר פשוט להשיב עם אישור ההעברה.\n\nתודה,\n${agentName}\nANANDA`,
    };
  }
  if (lang === 'bg') {
    return {
      subject: `Напомняне: проформа ${o.number} – ${money}`,
      body: `Здравейте,\n\nПроформа ${o.number} на стойност ${money} беше с падеж ${due}${daysLate > 0 ? ` и е просрочена с ${daysLate} дни` : ''}. Все още не сме получили плащането.\n\nМоля, преведете сумата с основание ${o.number}. Ако вече сте платили, моля, изпратете ни платежното нареждане.\n\nБлагодаря!\n${agentName}\nANANDA`,
    };
  }
  return {
    subject: `Reminder: proforma ${o.number} – ${money}`,
    body: `Hello,\n\nProforma ${o.number} for ${money} was due on ${due}${daysLate > 0 ? ` and is now ${daysLate} day${daysLate === 1 ? '' : 's'} late` : ''}. We have not received the payment yet.\n\nPlease transfer the amount quoting ${o.number}. If you have already paid, just reply with the payment confirmation.\n\nThank you,\n${agentName}\nANANDA`,
  };
}

/** The 7-day stock hold ran out without payment: tell the customer the stock is no longer reserved. */
export function holdEndedEmail(o: OrderRecord, agentName: string): { subject: string; text: string } {
  const money = formatMoney(o.totalCents, o.language);
  if (o.language === 'he') {
    return {
      subject: `ANANDA ${o.number}: המלאי כבר לא שמור`,
      text: `שלום,\n\nשמרנו עבורכם את המלאי של פרופורמה ${o.number} (${money}) במשך 7 ימים, והתשלום עדיין לא התקבל. המלאי כבר לא שמור.\n\nעדיין אפשר לשלם עם ${o.number} כאסמכתא; נשלח את ההזמנה מהמלאי הזמין.\n\nבברכה,\n${agentName}\nANANDA`,
    };
  }
  if (o.language === 'bg') {
    return {
      subject: `ANANDA ${o.number}: стоката вече не е запазена`,
      text: `Здравейте,\n\nЗапазихме стоката по проформа ${o.number} (${money}) за 7 дни, но все още не сме получили плащането. Стоката вече не е запазена за вас.\n\nВсе още можете да платите с основание ${o.number}; ще изпратим поръчката от наличната стока.\n\nПоздрави,\n${agentName}\nANANDA`,
    };
  }
  return {
    subject: `ANANDA ${o.number}: your stock is no longer reserved`,
    text: `Hello,\n\nWe held the stock for proforma ${o.number} (${money}) for 7 days, and we haven't received the payment yet, so it is no longer reserved for you.\n\nYou can still pay with ${o.number} as the reference; we'll ship from the stock available then.\n\nBest regards,\n${agentName}\nANANDA`,
  };
}
