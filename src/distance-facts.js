// Расстояния в метрах. Для каждого ориентира указываем, что именно измерено,
// и маршрут в неопределённой форме для сравнения «дважды».
const lengthOf = (meters, name, route, source) => ({
  meters, label: 'длина ' + name, part: 'длины ' + name, route, source,
});
const widthOf = (meters, name, route, source) => ({
  meters, label: 'ширина ' + name, part: 'ширины ' + name, route, source,
});

const greatLakes = 'https://www.epa.gov/system/files/documents/2025-03/p1004icu.pdf#page=8';
const encyclopedia = 'https://old.bigenc.ru/geography/text/5564134';

export const distanceFacts = [
  lengthOf(267.5, 'Дворцового моста в Петербурге', 'пройти по Дворцовому мосту в Петербурге',
    'https://www.mostotrest-spb.ru/bridges/dvorczovyj'),
  lengthOf(394.3, 'Литейного моста в Петербурге', 'перейти Неву по Литейному мосту',
    'https://www.mostotrest-spb.ru/bridges/litejnyj'),
  lengthOf(582, 'Троицкого моста в Петербурге', 'перейти Неву по Троицкому мосту',
    'https://mostotrest-spb.ru/bridges/troiczkij'),
  lengthOf(1149, 'моста Харбор-Бридж в Сиднее с подходами', 'пройти по Харбор-Бридж в Сиднее от начала до конца',
    'https://www.transport.nsw.gov.au/system/files/media/documents/2023/harbour-bridge-history.pdf#page=3'),
  lengthOf(1200, 'бульвара Рамбла в Барселоне', 'пройти по всей Рамбле в Барселоне',
    'https://bid.barcelonaturisme.com/wv3/es/page/1061/la-rambla.html'),
  lengthOf(1900, 'Елисейских Полей в Париже', 'пройти по Елисейским Полям от площади Согласия до Триумфальной арки',
    'https://parisjetaime.com/eng/article/all-you-need-to-know-about-the-champs-elysees-a708'),
  lengthOf(2737, 'моста «Золотые Ворота» в Сан-Франциско с подходами', 'пройти по мосту «Золотые Ворота» от начала до конца',
    'https://www.goldengate.org/bridge/history-research/statistics-data/design-construction-stats/'),
  lengthOf(4500, 'Невского проспекта в Петербурге', 'пройти по всему Невскому проспекту',
    'https://s579.rprim.gov.spb.ru/materials/kollegy/Mohova/sbornik_lybim_gorod.pdf#page=25'),
  lengthOf(6500, 'трассы межконтинентального заплыва через Босфор', 'проплыть по трассе заплыва через Босфор из Азии в Европу',
    'https://olimpiyat.org.tr/Haber-Detay/bogazicinde-buyuk-bulusma-2500-yuzucu-asyadan-avrupaya-kulac-atti/12069'),
  lengthOf(7845, 'Эресуннского моста между Данией и Швецией', 'проехать по Эресуннскому мосту между Данией и Швецией',
    'https://www.oresundsbron.com/en/about-oresundsbron/about-us/facts-about-oresundsbron/bridge-pylons-and-cable-stays'),
  lengthOf(11871, 'набережной Фонтанки в Петербурге', 'пройти по всей набережной Фонтанки в Петербурге',
    'https://mostotrest-spb.ru/embankments/naberezhnaya-reki-fontanki'),
  widthOf(13000, 'Гибралтарского пролива в самом узком месте', 'пересечь Гибралтарский пролив в самом узком месте',
    'https://www.esa.int/media/strait-of-gibraltar-en-377600'),
  lengthOf(17000, 'озера Уиндермир в Англии', 'пересечь озеро Уиндермир в Англии с севера на юг',
    'https://lakedistrict.gov.uk/authority/contact-us/media-centre/facts-and-figures/'),
  lengthOf(25400, 'Петербургской дамбы в Финском заливе', 'проехать по всей Петербургской дамбе в Финском заливе', encyclopedia),
  widthOf(33000, 'пролива Па-де-Кале в самом узком месте', 'пересечь Ла-Манш в самом узком месте',
    'https://science.nasa.gov/earth/earth-observatory/the-strait-of-dover-6840/'),
  lengthOf(35000, 'озера Тахо в США', 'проплыть вдоль всего озера Тахо в США',
    'https://calval.cr.usgs.gov/apps/lake-tahoe'),
  { meters: 42195, label: 'марафонская дистанция', part: 'марафонской дистанции',
    route: 'пробежать марафон', exact: true, source: 'https://worldathletics.org/disciplines/road-running-event/marathon' },
  lengthOf(72300, 'Женевского озера', 'проплыть вдоль всего Женевского озера',
    'https://cipel.org/wp-content/uploads/2025/02/fiche-signaletique-leman-2024.pdf#page=1'),
  lengthOf(74000, 'Невы от Ладожского озера до Финского залива', 'пройти по Неве от Ладожского озера до Финского залива', encyclopedia),
  lengthOf(80000, 'Панамского канала', 'пройти по Панамскому каналу из Атлантики в Тихий океан',
    'https://pancanal.com/en/history-of-the-panama-canal/'),
  widthOf(82000, 'Берингова пролива в самом узком месте', 'пересечь Берингов пролив в самом узком месте',
    'https://science.nasa.gov/earth/earth-observatory/yesterday-and-tomorrow-islands-91638/'),
  lengthOf(109000, 'Московской кольцевой автодороги', 'объехать Москву по МКАД',
    'https://transport.mos.ru/mostrans/all_news/126798'),
  lengthOf(128000, 'канала имени Москвы', 'пройти по каналу имени Москвы от Волги до Москвы-реки',
    'https://www.mos.ru/upload/documents/files/9940/SevernyRechnoyVokzal_all_pgs.pdf#page=13'),
  lengthOf(182000, 'озера Иссык-Куль с запада на восток', 'пересечь Иссык-Куль с запада на восток',
    'https://www.gov.kg/storage/media/npa/4743/692e8d7c9d25f.pdf#page=4'),
  lengthOf(193300, 'Суэцкого канала', 'пройти по Суэцкому каналу от Средиземного моря до Красного',
    'https://www.suezcanal.gov.eg/English/Pages/FAQ.aspx'),
  lengthOf(202000, 'канала Ридо в Канаде', 'пройти по каналу Ридо от Оттавы до Кингстона',
    'https://parks.canada.ca/lhn-nhs/on/rideau/visit/navigation/points-retenir-navigation-facts'),
  lengthOf(311000, 'озера Онтарио', 'проплыть вдоль всего озера Онтарио', greatLakes),
  lengthOf(388000, 'озера Эри', 'проплыть вдоль всего озера Эри', greatLakes),
  lengthOf(494000, 'озера Мичиган', 'проплыть вдоль всего озера Мичиган', greatLakes),
  lengthOf(614000, 'озера Балхаш в Казахстане', 'проплыть вдоль всего Балхаша',
    'https://oq.gov.kz/ru/abai/balqash-koli'),
  lengthOf(636000, 'озера Байкал', 'проплыть вдоль всего Байкала',
    'https://whc.unesco.org/document/205395#page=31'),
  lengthOf(780000, 'Сены от истока до Ла-Манша', 'проследовать вдоль Сены от истока до Ла-Манша',
    'https://seine-normandie.eaufrance.fr/fileadmin/Fichiers/Textes_et_donnees/EDL/2_EDL_SN_2013_preambule_caracterisatioon_bassin_p19_33.pdf#page=10'),
  lengthOf(1233000, 'Рейна от Альп до Северного моря', 'пройти вдоль Рейна от Альп до Северного моря',
    'https://www.iksr.org/fileadmin/user_upload/DKDM/Dokumente/BWP-HWRMP/EN/bwp_En_RMBP_2021_01.pdf#page=10'),
  lengthOf(3530000, 'Волги от истока до Каспийского моря', 'пройти вдоль Волги от истока до Каспийского моря', encyclopedia),

  // Мосты, улицы и городские маршруты
  lengthOf(244, 'Тауэрского моста в Лондоне',
    'пройти по Тауэрскому мосту',
    'https://en.wikipedia.org/wiki/Tower_Bridge'),

  lengthOf(1834, 'Бруклинского моста в Нью-Йорке',
    'пройти по Бруклинскому мосту',
    'https://en.wikipedia.org/wiki/Brooklyn_Bridge'),

  lengthOf(2100, 'улицы Арбат в Москве вместе с Новым Арбатом',
    'пройти по Арбату и Новому Арбату',
    'https://ru.wikipedia.org/wiki/Арбат'),

  lengthOf(6400, 'Лас-Вегас-Стрип',
    'пройти по всей Лас-Вегас-Стрип',
    'https://en.wikipedia.org/wiki/Las_Vegas_Strip'),

  lengthOf(15600, 'Садового кольца в Москве',
    'обойти Москву по Садовому кольцу',
    'https://ru.wikipedia.org/wiki/Садовое_кольцо'),

  lengthOf(21600, 'острова Манхэттен',
    'пройти Манхэттен с севера на юг',
    'https://en.wikipedia.org/wiki/Manhattan'),

  lengthOf(50450, 'Евротоннеля под Ла-Маншем',
    'преодолеть весь Евротоннель',
    'https://en.wikipedia.org/wiki/Channel_Tunnel'),

  // Реки и каналы
  lengthOf(3800, 'Гранд-канала в Венеции',
    'проплыть по всему Гранд-каналу в Венеции',
    'https://en.wikipedia.org/wiki/Grand_Canal_(Venice)'),

  lengthOf(4670, 'реки Мойки в Петербурге',
    'проплыть вдоль всей Мойки',
    'https://ru.wikipedia.org/wiki/Мойка_(река)'),

  lengthOf(6700, 'реки Фонтанки в Петербурге',
    'проплыть по всей Фонтанке',
    'https://ru.wikipedia.org/wiki/Фонтанка'),

  lengthOf(101000, 'Кильского канала',
    'пройти по Кильскому каналу',
    'https://en.wikipedia.org/wiki/Kiel_Canal'),

  lengthOf(231000, 'Южного канала во Франции',
    'пройти по всему Южному каналу',
    'https://en.wikipedia.org/wiki/Canal_du_Midi'),

  lengthOf(334000, 'Темзы',
    'пройти вдоль Темзы от истока до устья',
    'https://en.wikipedia.org/wiki/River_Thames'),

  lengthOf(473000, 'Москвы-реки',
    'пройти вдоль всей Москвы-реки',
    'https://ru.wikipedia.org/wiki/Москва_(река)'),

  lengthOf(652000, 'реки По в Италии',
    'пройти вдоль всей реки По',
    'https://en.wikipedia.org/wiki/Po_(river)'),

  lengthOf(1006000, 'реки Тахо на Пиренейском полуострове',
    'пройти вдоль всей реки Тахо',
    'https://en.wikipedia.org/wiki/Tagus'),

  lengthOf(1006000, 'Луары во Франции',
    'пройти вдоль всей Луары',
    'https://en.wikipedia.org/wiki/Loire'),

  lengthOf(1094000, 'Эльбы',
    'пройти вдоль всей Эльбы',
    'https://en.wikipedia.org/wiki/Elbe'),

  lengthOf(2450000, 'Ишима',
    'пройти вдоль Ишима от истока до устья',
    'https://ru.wikipedia.org/wiki/Ишим_(река)'),

  lengthOf(2850000, 'Дуная',
    'пройти вдоль Дуная до Чёрного моря',
    'https://en.wikipedia.org/wiki/Danube'),

  lengthOf(6400000, 'Амазонки',
    'пройти вдоль всей Амазонки',
    'https://en.wikipedia.org/wiki/Amazon_River'),

  lengthOf(6650000, 'Нила',
    'пройти вдоль всего Нила',
    'https://en.wikipedia.org/wiki/Nile'),

  // Озёра
  lengthOf(2120, 'озера Блед в Словении',
    'пересечь озеро Блед вдоль',
    'https://en.wikipedia.org/wiki/Lake_Bled'),

  lengthOf(7400, 'озера Боровое в Казахстане',
    'пересечь озеро Боровое вдоль',
    'https://ru.wikipedia.org/wiki/Боровое_(озеро,_Акмолинская_область)'),

  lengthOf(36500, 'озера Маркаколь в Казахстане',
    'пересечь озеро Маркаколь вдоль',
    'https://ru.wikipedia.org/wiki/Маркаколь'),

  lengthOf(46000, 'озера Комо в Италии',
    'проплыть вдоль всего озера Комо',
    'https://en.wikipedia.org/wiki/Lake_Como'),

  lengthOf(51700, 'озера Гарда в Италии',
    'проплыть вдоль всего озера Гарда',
    'https://en.wikipedia.org/wiki/Lake_Garda'),

  lengthOf(54000, 'озера Лох-Ломонд в Шотландии',
    'преодолеть расстояние вдоль озера Лох-Ломонд',
    'https://en.wikipedia.org/wiki/Loch_Lomond'),

  lengthOf(63000, 'Боденского озера',
    'проплыть вдоль всего Боденского озера',
    'https://en.wikipedia.org/wiki/Lake_Constance'),

  lengthOf(77000, 'озера Балатон в Венгрии',
    'проплыть вдоль всего Балатона',
    'https://en.wikipedia.org/wiki/Lake_Balaton'),

  lengthOf(219000, 'Ладожского озера',
    'пересечь Ладожское озеро с севера на юг',
    'https://ru.wikipedia.org/wiki/Ладожское_озеро'),

  lengthOf(245000, 'Онежского озера',
    'проплыть вдоль всего Онежского озера',
    'https://ru.wikipedia.org/wiki/Онежское_озеро'),

  lengthOf(563000, 'озера Верхнего в Северной Америке',
    'проплыть вдоль всего озера Верхнего',
    'https://en.wikipedia.org/wiki/Lake_Superior'),

  lengthOf(673000, 'озера Танганьика в Африке',
    'проплыть вдоль всей Танганьики',
    'https://en.wikipedia.org/wiki/Lake_Tanganyika'),

  // Проливы и водные маршруты
  widthOf(700, 'Босфора в самом узком месте',
    'пересечь Босфор в самом узком месте',
    'https://en.wikipedia.org/wiki/Bosphorus'),

  lengthOf(6300, 'Коринфского канала в Греции',
    'проплыть по всему Коринфскому каналу',
    'https://en.wikipedia.org/wiki/Corinth_Canal'),

  widthOf(11000, 'пролива Эресунн в районе моста',
    'пересечь пролив Эресунн в районе моста',
    'https://en.wikipedia.org/wiki/Øresund'),

  lengthOf(31000, 'пролива Босфор',
    'проплыть по Босфору от Чёрного до Мраморного моря',
    'https://en.wikipedia.org/wiki/Bosphorus'),

  // Спортивные дистанции
  { meters: 1500, label: 'олимпийская дистанция 1500 метров',
    part: 'олимпийской дистанции 1500 метров',
    route: 'проплыть олимпийскую дистанцию 1500 метров',
    exact: true,
    source: 'https://en.wikipedia.org/wiki/Swimming_at_the_Summer_Olympics' },

  lengthOf(3337, 'гоночной трассы Формулы-1 в Монако',
    'проехать круг по трассе Формулы-1 в Монако',
    'https://en.wikipedia.org/wiki/Circuit_de_Monaco'),

  lengthOf(5793, 'гоночной трассы в Монце',
    'проехать круг по трассе в Монце',
    'https://en.wikipedia.org/wiki/Monza_Circuit'),

  lengthOf(7004, 'гоночной трассы Спа-Франкоршам',
    'проехать круг по трассе Спа-Франкоршам',
    'https://en.wikipedia.org/wiki/Circuit_de_Spa-Francorchamps'),

  { meters: 10000, label: 'олимпийская дистанция плавания на открытой воде',
    part: 'олимпийской дистанции плавания на открытой воде',
    route: 'проплыть олимпийский плавательный марафон',
    exact: true,
    source: 'https://en.wikipedia.org/wiki/Marathon_swimming' },

  lengthOf(20832, 'Северной петли Нюрбургринга',
    'проехать круг по Северной петле Нюрбургринга',
    'https://en.wikipedia.org/wiki/Nürburgring'),

  { meters: 21097.5, label: 'полумарафонская дистанция',
    part: 'полумарафонской дистанции',
    route: 'пробежать полумарафон',
    exact: true,
    source: 'https://en.wikipedia.org/wiki/Half_marathon' },

  // Большие путешествия
  lengthOf(380000, 'Романтической дороги в Германии',
    'проехать по всей Романтической дороге',
    'https://en.wikipedia.org/wiki/Romantic_Road'),

  lengthOf(1322000, 'кольцевой дороги Исландии',
    'объехать Исландию по кольцевой дороге',
    'https://en.wikipedia.org/wiki/Route_1_(Iceland)'),

  lengthOf(3940000, 'исторической трассы Route 66 в США',
    'проехать по всей трассе Route 66',
    'https://en.wikipedia.org/wiki/U.S._Route_66'),

  lengthOf(9289000, 'Транссибирской магистрали',
    'проехать на поезде от Москвы до Владивостока',
    'https://ru.wikipedia.org/wiki/Транссибирская_магистраль'),

  lengthOf(40075000, 'экватора Земли',
    'совершить кругосветное путешествие по экватору',
    'https://en.wikipedia.org/wiki/Equator'),
];

function comparison({ fact, factor, target }, distance) {
  const precise = fact.exact && distance === target;
  let text;
  if (factor === 2) text = `Это ${precise ? '' : 'примерно '}как дважды ${fact.route}`;
  else if (factor === .5) text = `Это ${precise ? '' : 'примерно '}половина ${fact.part}`;
  else if (distance < target) text = `Это почти ${fact.label}`;
  else if (distance > target) text = `Это больше, чем ${fact.label}`;
  else text = `Это ${precise ? 'ровно' : 'примерно'} ${fact.label}`;

  const inKm = fact.meters >= 1000;
  const value = inKm ? fact.meters / 1000 : fact.meters;
  return `${text} (${value.toLocaleString('ru-RU', { maximumFractionDigits: 4 })} ${inKm ? 'км' : 'м'}).`;
}

export function selectDistanceFact(distance, year = 0) {
  if (!Number.isFinite(distance) || distance <= 0) return null;
  if (distance < 250) return { lengths: distance / 50 };

  const choices = [];
  for (const fact of distanceFacts) {
    for (const factor of [1, .5, 2]) {
      const target = fact.meters * factor;
      const error = Math.abs(distance - target) / target;
      // «Почти» допускает недобор до 12%, половина и двойной путь — отклонение до 6%.
      if (factor === 1 ? distance < target * .88 : error > .06) continue;
      choices.push({ fact, factor, target, error });
    }
  }
  choices.sort((a, b) => a.error - b.error);
  const best = choices[0];
  // Среди близких вариантов выбор воспроизводится без сохранения состояния.
  const near = choices.slice(0, 3).filter(item => item.error <= best.error + .02);
  const selected = best.error === 0 ? best : near[(year + Math.round(distance)) % near.length];
  return { text: comparison(selected, distance), source: selected.fact.source };
}
