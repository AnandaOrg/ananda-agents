import type { Locale } from '@ananda-agents/shared';

/** The sign-in link e-mail, in the person's app language. */
export function signInLinkEmail(locale: Locale, name: string, url: string, minutes: number): { subject: string; text: string } {
  const first = name.split(' ')[0];
  if (locale === 'bg')
    return {
      subject: 'Вашата връзка за вход в ANANDA',
      text: `Здравейте, ${first},\n\nВлезте в ANANDA с тази връзка:\n${url}\n\nТя работи ${minutes} минути и само веднъж. След нея ще ви поискаме кода от приложението за удостоверяване.\n\nАко не сте поискали вход, просто игнорирайте този имейл.\n\nANANDA`,
    };
  if (locale === 'he')
    return {
      subject: 'קישור הכניסה שלך ל-ANANDA',
      text: `שלום ${first},\n\nכניסה ל-ANANDA בקישור הזה:\n${url}\n\nהוא עובד ${minutes} דקות ופעם אחת בלבד. אחריו נבקש את הקוד מאפליקציית האימות.\n\nאם לא ביקשת להיכנס, אפשר להתעלם מהמייל הזה.\n\nANANDA`,
    };
  return {
    subject: 'Your ANANDA sign-in link',
    text: `Hello ${first},\n\nSign in to ANANDA with this link:\n${url}\n\nIt works for ${minutes} minutes and only once. After it, we'll ask for the code from your authenticator app.\n\nIf you didn't ask to sign in, you can ignore this e-mail.\n\nANANDA`,
  };
}

/** Sent to the new address: the change only happens when this link is opened. */
export function confirmEmailEmail(locale: Locale, name: string, url: string, hours: number): { subject: string; text: string } {
  const first = name.split(' ')[0];
  if (locale === 'bg')
    return {
      subject: 'Потвърдете новия си имейл за ANANDA',
      text: `Здравейте, ${first},\n\nЗа да влизате в ANANDA с този имейл, отворете връзката:\n${url}\n\nТя работи ${hours} часа и само веднъж. Дотогава влизате със стария си имейл.\n\nАко не сте поискали промяната, игнорирайте този имейл.\n\nANANDA`,
    };
  if (locale === 'he')
    return {
      subject: 'אישור הדוא״ל החדש שלך ל-ANANDA',
      text: `שלום ${first},\n\nכדי להיכנס ל-ANANDA עם הדוא״ל הזה, פתחו את הקישור:\n${url}\n\nהוא עובד ${hours} שעות ופעם אחת בלבד. עד אז נכנסים עם הדוא״ל הקודם.\n\nאם לא ביקשתם את השינוי, אפשר להתעלם מהמייל הזה.\n\nANANDA`,
    };
  return {
    subject: 'Confirm your new ANANDA e-mail',
    text: `Hello ${first},\n\nTo sign in to ANANDA with this e-mail, open this link:\n${url}\n\nIt works for ${hours} hours and only once. Until then you sign in with your old e-mail.\n\nIf you didn't ask for this change, you can ignore this e-mail.\n\nANANDA`,
  };
}

/** Sent to the old address, when a change is asked for and when it's done. */
export function emailChangeNotice(locale: Locale, name: string, newEmail: string, done: boolean): { subject: string; text: string } {
  const first = name.split(' ')[0];
  if (locale === 'bg')
    return {
      subject: done ? 'Имейлът ви за ANANDA е сменен' : 'Поискана е смяна на имейла ви за ANANDA',
      text: done
        ? `Здравейте, ${first},\n\nОт сега влизате в ANANDA с ${newEmail}. Там отиват и известията.\n\nНе сте били вие? Пишете на администратора веднага.\n\nANANDA`
        : `Здравейте, ${first},\n\nПоискана е смяна на имейла ви за вход на ${newEmail}. Тя става, когато се отвори връзката, изпратена там.\n\nНе сте били вие? Откажете я в Настройки › Профил и кажете на администратора.\n\nANANDA`,
    };
  if (locale === 'he')
    return {
      subject: done ? 'הדוא״ל שלך ל-ANANDA הוחלף' : 'התבקש שינוי של הדוא״ל שלך ל-ANANDA',
      text: done
        ? `שלום ${first},\n\nמעכשיו נכנסים ל-ANANDA עם ${newEmail}. גם ההתראות נשלחות לשם.\n\nזה לא הייתם אתם? כתבו למנהל מיד.\n\nANANDA`
        : `שלום ${first},\n\nהתבקש שינוי של הדוא״ל להתחברות ל-${newEmail}. השינוי יקרה כשהקישור שנשלח לשם ייפתח.\n\nזה לא הייתם אתם? בטלו בהגדרות › פרופיל ועדכנו את המנהל.\n\nANANDA`,
    };
  return {
    subject: done ? 'Your ANANDA e-mail was changed' : 'A change of your ANANDA e-mail was asked for',
    text: done
      ? `Hello ${first},\n\nFrom now on you sign in to ANANDA with ${newEmail}. Notifications go there too.\n\nDidn't do this? Tell the Admin straight away.\n\nANANDA`
      : `Hello ${first},\n\nSomeone asked to change your sign-in e-mail to ${newEmail}. It changes once the link sent there is opened.\n\nDidn't do this? Cancel it in Settings › Profile and tell the Admin.\n\nANANDA`,
  };
}
