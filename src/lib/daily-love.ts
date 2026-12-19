/**
 * Mensajes diarios de amor, ternura y apoyo.
 * Selección determinista según la fecha YYYY-MM-DD para evitar diferencias en SSR.
 */
const DAILY_LOVE_MESSAGES: readonly string[] = [
  'Te amo con todo mi corazón. Qué orgullo ver la fuerza y dulzura con la que cuidas de nuestro bebé.',
  'Gracias por ser mi hogar y mi alegría cada día. Nuestro pequeño va a tener la mejor mamá del mundo.',
  'Hoy te recuerdo que eres valiente, preciosa y muy querida. Un paso a la vez, siempre contigo.',
  'Cada día que pasa nos acerca más a abrazar a nuestro bebé. No puedo ser más feliz a tu lado.',
  'Admiro cómo sacas adelante tus turnos sin perder tu sonrisa. Descansa todo lo que necesites hoy.',
  'Tu corazón es el lugar más bonito del mundo para mí y para nuestro peque. Te amo infinito.',
  'Que hoy sea un día ligero y lleno de calma. Aquí estoy para cuidarte y mimarte siempre.',
  'No hay nada más tierno que imaginar la carita de nuestro bebé sabiendo que se parecerá a ti.',
  'Eres mi persona favorita en todo el universo. Gracias por hacer nuestra familia tan bonita.',
  'Respira hondo, mi amor: lo estás haciendo increíble, mucho mejor de lo que imaginas.',
  'Te mereces todos los abrazos, mimos y siestas del mundo. Te quiero muchísimo.',
  'Qué suerte la mía compartir esta aventura tan mágica contigo. ¡Ya casi conocemos a nuestro amor!',
  'Incluso en los días cansados brillas muchísimo. Estoy muy orgulloso de ti.',
  'Nuestro bebé ya siente todo el amor y la paz que le das cada día. Gracias por cuidarlo tan bien.',
  'Prometo seguir haciéndote reír y apoyándote en cada paso. Te amo hoy y siempre.',
  'Eres fuerte como una campeona y tierna como nadie. ¡Qué equipazo hacemos!',
  'Tómate un respiro cuando lo necesites; lo más importante hoy es que tú estés bien.',
  'Me haces el hombre más afortunado del mundo con solo mirarte. Te amo muchísimo.',
  'Hoy es un buen día para recordar lo mucho que vales y lo feliz que nos haces.',
  'Cada latido de nuestro bebé es una razón más para sonreír contigo. Gracias por existir.',
  'No estás sola en nada: tu mano y la mía van juntas en cada turno y en cada descanso.',
  'Te mando un abrazo gigante y mil besos para que hoy te sientas muy acompañada.',
  'Qué bonita te ves construyendo nuestra pequeña familia con tanto cariño.',
  'Si hoy cuesta un poco más, no pasa nada: te cuidas, descansas y mañana seguimos juntos.',
  'Eres mi calma en medio de las prisas y la mejor parte de todos mis días.',
  'Nuestro peque tiene una mamá guerrera y llena de luz. Te amo con locura.',
  'Gracias por tu paciencia, tu ternura y tu amor inmenso. Te elijo todos los días.',
  'Hoy date permiso para ir despacio y disfrutar las cosas bonitas del día.',
  'Estoy contando los días con una sonrisa enorme para vivir esta nueva etapa a tu lado.',
  'Todo lo que haces por nosotros vale oro. Te quiero más de lo que caben las palabras.',
  'Que esta noche descanses profundamente sabiendo que eres inmensamente amada.',
  'Siempre serás mi motivo favorito para volver a casa. ¡Te amo muchísimo, mi vida!',
];

function getDayIndex(dateStr: string): number {
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return 0;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const targetUtc = Date.UTC(year, month - 1, day);
  const startOfYearUtc = Date.UTC(year, 0, 1);
  const dayOfYear = Math.floor((targetUtc - startOfYearUtc) / 86_400_000);
  const safeDay = Number.isFinite(dayOfYear) && dayOfYear >= 0 ? dayOfYear : 0;

  return (safeDay + year) % DAILY_LOVE_MESSAGES.length;
}

export function getDailyLoveMessage(dateStr: string): string {
  return DAILY_LOVE_MESSAGES[getDayIndex(dateStr)];
}
