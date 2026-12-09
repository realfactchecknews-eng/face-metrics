# Доступ к ИИ-разбору из России: правила, запасные модели, 152-ФЗ

**Вывод (5 строк)**
1. Обходить блок нельзя, и это записано прямо. Условия OpenRouter (п. 5.7) запрещают давать клиентам доступ к закрытым моделям «including … by using virtual private networks and proxies». Нарушение — немедленная блокировка аккаунта. Google разрешает Gemini API только в странах из списка, России в нём нет. Перенос воркера в другой регион (Placement) для российских посетителей — тот же обход.
2. Страну OpenRouter определяет по запросу, который к нему приходит, то есть по запросу нашего воркера, а не браузера: «We strive to accurately provide to the Models the country of your originating request» (п. 6.8). Воркер выполняется в точке Cloudflare рядом с посетителем и шлёт только `Content-Type` и `Authorization`. Страну посетителя он не передаёт, но точка в РФ и есть «российский» запрос. Счётчик `aicolo:` в KV это подтвердит или опровергнет.
3. Легальный запасной путь из РФ — **Yandex AI Studio** с открытыми VLM (Qwen2.5-VL, Gemma 3). Примерно $0,003 за 1000 токенов, около $0,01 (≈ 1 ₽) за разбор. Минусы: цены и список моделей видны только в выдаче поиска (сайт отвечает капчей, её не обходил), а качество на лицах не проверено. Нужен замер на 52 размеченных лицах.
4. GigaChat не годится. Для новых юрлиц API закрыт с 01.11.2026, у физлиц соглашение запрещает загружать персональные данные третьих лиц (п. 8.7). На cloud.ru из моделей «картинка+текст» есть только DeepSeek-OCR-2, а это распознавание текста.
5. По 152-ФЗ российский провайдер — это не трансграничная передача, а поручение обработки (ст. 6 ч. 3). Иностранный (США) — уведомление РКН до начала, а с 30.10.2026 США всё ещё не в списке «адекватных» стран: после уведомления ждать 10 рабочих дней, РКН может запретить. Фото проходит через Cloudflare (США) при любом провайдере — вопрос юристу.

Проверено 09.12.2026 ночью. **Не проверено** — где страница не открылась или факт взят из выдачи поиска.

---

## 1. Почему 403 и что говорят правила

### 1.1 OpenRouter

Источник — [Terms of Service](https://openrouter.ai/terms), «Last Updated: August 31, 2026».

- **П. 5.7 Model Restrictions.**
  - Часть провайдеров не разрешает доступ пользователям, «who are located in certain countries or regions». Через OpenRouter к таким моделям обращаться нельзя.
  - Отдельно: «You agree not to, and will not allow your Authorized Users or customers to, (a) use the Service to access … Restricted Models, including without limitation by using virtual private networks and proxies; or (b) circumvent safeguards or measures…».
  - Нарушение — «material breach subject to immediate suspension and/or termination».
- **П. 6.8 Location of Originating Requests.** OpenRouter «strive[s] to accurately provide to the Models the country of your originating request», но не всегда может определить её точно.
- **П. Eligibility.** Владелец аккаунта должен быть старше 18 лет.
- **Текст ошибки.** Фразы «Access denied by security policy» в документации OpenRouter не нашёл. Описанная 403-ошибка у них — «Forbidden — Authentication successful but insufficient permissions» ([ForbiddenResponseError](https://openrouter.ai/docs/client-sdks/python/errors/forbiddenresponseerror.md)). Где именно ставится этот отказ, **не проверено**, это вопрос в их поддержку (CLAUDE.md, 06.12).
- **In-Region Routing** (`eu.openrouter.ai` / `us.openrouter.ai`) — про то, где обрабатывается запрос, а не откуда он пришёл. Работает только на тарифах Business и Enterprise ([документация](https://openrouter.ai/docs/guides/features/in-region-routing.md)). Это не решение.

### 1.2 Google: AI Studio / Gemini API и Vertex

- **Список стран** [Available regions](https://ai.google.dev/gemini-api/docs/available-regions.md.txt): России в нём нет (Украина есть).
- **Дополнительные условия Gemini API** ([terms](https://ai.google.dev/gemini-api/terms)):
  - «You may only access the Services (or make API Clients available to users) within an available region»;
  - **отдельный риск:** «You must be 18 years of age or older to use the APIs. You also will not use the Services as part of a website, application, or other service … that is directed towards or is likely to be accessed by individuals under the age of 18». При аудитории 14–25 лет это нарушение условий Google независимо от России, даже если моделей младше 18 мы не оцениваем.
- **Vertex AI** (теперь «Gemini Enterprise Agent Platform», так его называет та же страница регионов):
  - Google Cloud в марте 2022 перестал принимать новых клиентов из России: «We can confirm we are not accepting new Google Cloud customers in Russia at this time» ([TechCrunch, 10.03.2022](https://techcrunch.com/2022/03/10/amazon-microsoft-and-google-have-suspended-cloud-sales-in-russia/)).
  - Изменилось ли это к декабрю 2026 — **не проверено**.
- **Как Google определяет страну.** [Meduza, 14.08.2026](https://meduza.io/en/news/2026/08/14/gemini-s-vpn-workaround-stops-working-for-some-users-in-russia): Gemini и раньше был недоступен с российских IP, а в августе перестал работать у части пользователей с VPN. Эксперты kod.ru связывают это с тем, что Google определяет страну не только по IP. Это потребительский Gemini, не API.

### 1.3 Что видит OpenRouter от нашего воркера

- **Где выполняется воркер.** «By default, Workers … run in a data center closest to where the request was received» ([Cloudflare Placement](https://developers.cloudflare.com/workers/configuration/placement/)). Посетитель из Москвы — воркер в московской точке, запрос в OpenRouter уходит оттуда же.
- **Что передаёт наш код.** `worker.js` (строки 634–637, только чтение) шлёт в OpenRouter только `Content-Type` и `Authorization`. Ни IP посетителя, ни `cf-ipcountry` мы не пробрасываем.
- **Что добавляет Cloudflare** ([HTTP headers](https://developers.cloudflare.com/fundamentals/reference/http-headers/), «Last updated Dec 8, 2026»):
  - к подзапросам воркера — заголовок `CF-Worker` с именем нашей зоны;
  - openrouter.ai сам стоит за Cloudflare (ответ `server: cloudflare`, проверено 09.12), поэтому наш запрос межзонный, и в нём «the CF-Connecting-IP value will be set to the Worker client IP address '2a06:98c0:3600::103'». То есть IP посетителя OpenRouter не видит.
- **Отсюда гипотеза.** Страну OpenRouter берёт из того, что Cloudflare знает о точке, где выполнился наш воркер. Как именно Cloudflare определяет страну для межзонного подзапроса воркера, в документации не описано — **не проверено**. Совпадает с гипотезой в `worker.js` от 07.12. Проверка — `wrangler kv key get aicolo:ГГГГ-ММ-ДД --remote`: если провалы сосредоточены на точках `… RU`, гипотеза верна.
- **Почему Placement — не решение.** Технически можно выполнять воркер ближе к бэкенду (`"placement": {"region": "gcp:us-east4"}`). Для посетителей из России это именно то, что п. 5.7 называет обходом мер провайдера, а Google — использованием вне разрешённых стран. По условиям задачи и по их правилам — нельзя.

## 2. Легальные vision-модели из РФ

| | **Yandex AI Studio (Qwen2.5-VL, Gemma 3)** | **GigaChat (Сбер)** | **cloud.ru Evolution Foundation Models** | **Свой Qwen3-VL на российском GPU** |
|---|---|---|---|---|
| **Доступность** | Открытые VLM: «Qwen2.5 VL», «Qwen 2.5 VL 32B Instruct», «Gemma3 27B». Gemma 3 27B по документации «доступна до 15 мая 2026» — возможно, уже снята. Всё из выдачи поиска, **не проверено**: сайт AI Studio отдаёт капчу | Юрлица: «Сервис недоступен для подключения новых корпоративных клиентов» с 01.11.2026; у действующих pay-as-you-go работал «до 30 ноября 2026 года включительно» ([тарифы юрлиц](https://developers.sber.ru/docs/ru/gigachat/tariffs/legal-tariffs.md)). Физлица: freemium, новые пакеты не продаются ([тарифы физлиц](https://developers.sber.ru/docs/ru/gigachat/tariffs/individual-tariffs.md)). Новым клиентам Сбер предлагает cloud.ru | В фильтре «image+text-to-text» ровно одна модель — **DeepSeek-OCR-2** ([каталог](https://cloud.ru/products/evolution-ai-factory/catalog-foundation-models?type=image+text-to-text)). Принимают ли изображения модели GigaChat-4 на cloud.ru, **не проверено** | Qwen3-VL-8B и Qwen3-VL-32B — лицензия Apache-2.0, Qwen2.5-VL-32B — тоже Apache-2.0 (карточки на Hugging Face). GPU-хостинги РФ не сравнивал — **не проверено** |
| **Цена: фото + ~1500 токенов** | По выдаче поиска: Qwen 2.5 VL 32B — $0,00336 за 1000 токенов, Gemma3 27B — $0,00333, Qwen2.5 VL 7B — $0,00082. При ~3000 токенов на разбор ≈ **$0,01** (32B) или **$0,0025** (7B). Выделенный инстанс Qwen 2.5 VL 32B — $6,70 в час. **Не проверено** | Для действующих: GigaChat Max 0,65 ₽ за 1000 токенов с НДС; картинка — до 1792 токенов ([работа с файлами](https://developers.sber.ru/docs/ru/gigachat/guides/working-with-files.md)). ≈ **2,1 ₽** за разбор — но подключиться уже нельзя | DeepSeek-OCR-2: 54,9 ₽ / 61 ₽ за 1 млн токенов, но для описания лица не годится | Аренда GPU в час, цены не собирал |
| **Качество описания лица** | **Не проверено**: фото лиц никуда не загружал (правило задачи). Владелец уже отсеивал более дешёвые модели (память `modeli-deshevle-ne-rabotayut` в CLAUDE.md) | **Не проверено** | Не годится (OCR) | **Не проверено** |
| **Правила про фото людей** | Условия AI Studio от 16.10.2026 ([Terms of Use](https://yandex.com/legal/cloud_terms_yandex_ai_studio/en/)): клиент поручает Яндексу обработку персональных данных из запросов и гарантирует, что в них нет «special categories of personal data, biometric personal data». Для сторонних моделей действуют их условия, в том числе [Gemma Prohibited Use Policy](https://ai.google.dev/gemma/prohibited_use_policy): запрещено «generating content that may have unfair or adverse impacts on people, particularly … related to sensitive or protected characteristics». Прямого запрета на оценку внешности не нашёл | Физлица, п. 8.7 [соглашения](https://developers.sber.ru/docs/ru/policies/gigachat-agreement/individuals): клиент «обязуется не предоставлять/загружать в Сервис какие-либо персональные данные третьих лиц». Freemium — «исключительно в личных некоммерческих целях» (п. 2.4). **FaceRate под это не подходит** | **Не проверено** | Только лицензия модели. Apache-2.0 оценку внешности не запрещает |

**Алиса / YandexGPT.** В AI Studio доступна текстовая Alice AI LLM. Открыта ли разработчикам Alice AI VLM, найти не удалось — **не проверено**.

## 3. 152-ФЗ: фото российскому провайдеру и иностранному

Тексты статей — [КонсультантПлюс, 152-ФЗ](https://www.consultant.ru/document/cons_doc_LAW_61801/).

| | Российский провайдер (Яндекс в РФ) | Иностранный (OpenRouter, Google, xAI — США) |
|---|---|---|
| Что это юридически | Поручение обработки (ст. 6 ч. 3): «с согласия субъекта … на основании заключаемого с этим лицом договора». Условия Яндекса построены как поручение | Трансграничная передача (ст. 12) |
| Уведомление РКН | Не нужно | Нужно до начала: «Оператор до начала осуществления деятельности по трансграничной передаче … обязан уведомить» (ч. 3). Заранее собрать сведения о получателе (ч. 5) |
| Страна-получатель | — | США **нет** в перечне «адекватных» стран: приказ РКН от 16.09.2026 № 253, действует с 30.10.2026, 88 стран, «США, как и раньше, в перечень не входят» ([ppt.ru](https://ppt.ru/columns/personalnyy-vopros/s-30-oktyabrya-deystvuet-novyy-perechen-stran-dlya-transgranichnoy-peredachi-pdn), [обзор приказа](https://ppt.ru/obzory/vstupaet-v-silu/prikaz-roskomnadzora-16-09-2026-253)). После уведомления в такие страны передавать нельзя, пока не пройдут 10 рабочих дней на решение РКН (ч. 9 и 11, ред. 265-ФЗ от 26.07.2026). РКН может запретить или ограничить передачу (ч. 8, 12) |
| Локализация (ст. 18 ч. 5) | Выполняется | «запись, систематизация, накопление, хранение … с использованием баз данных, находящихся за пределами территории РФ, не допускаются». FaceRate фото не хранит, но покрывает ли это норма — **вопрос юристу** |
| Согласие и политика | Назвать Яндекс обработчиком в политике и согласии | Уже названы OpenRouter, Google, xAI, Cloudflare (`privacy.html`, прошлый отчёт) |

**Фото = биометрия?**
- По ст. 11 ч. 1 биометрия — это сведения, «на основании которых можно установить его личность … и которые используются оператором для установления личности». FaceRate личность не устанавливает.
- Но письмо РКН от 29.08.2022 № 08-78032 в пересказе 1С трактует фото на сайте как биометрию ([its.1c.ru](https://its.1c.ru/db/content/newsclar/src/481252.htm)). Позиция неоднозначна — **вопрос юристу**.
- Это важно и для Яндекса: его условия требуют гарантии, что биометрии в запросах нет.

**Cloudflare в цепочке.** Фото идёт через воркер Cloudflare (компания из США) при любом ИИ-провайдере. Даже с Яндексом путь «без иностранцев» потребует звать модель не из воркера, а с российского сервера. Как это квалифицировать — **вопрос юристу**.

## 4. Лучший запасной путь

1. **Ничего не обходить.** Посетителям из РФ не отправлять запросы в OpenRouter через другие регионы, VPN или прокси: это п. 5.7 OpenRouter и условия Google. Цена ошибки — блокировка аккаунта OpenRouter для всех, не только для россиян.
2. **Запасная модель для запросов из российских точек Cloudflare — Yandex AI Studio.** Признак — `request.cf.country === 'RU'` или точка из `aicolo`. Начать с Qwen 2.5 VL 32B; если в каталоге уже есть Qwen3-VL — с неё. Перед выкаткой:
   - **замер на 52 лицах** (CLAUDE.md) — без него неизвестно, не испортит ли модель тиры;
   - проверка возраста (`AGE_GUARD`) должна работать и на новой модели;
   - договор с Яндексом как поручение и строка в `privacy.html`.
3. **Если Яндекс не проходит по качеству** — свой Qwen3-VL-32B (Apache-2.0) на российском GPU-сервере. Дороже на старте, зато без чужих правил о контенте, и данные остаются в РФ.
4. **GigaChat не рассматривать**, пока не появится vision на cloud.ru и условия, разрешающие фото третьих лиц.
5. **Параллельно (решение владельца)**:
   - юрист по уведомлению РКН (США вне списка) и по вопросу «фото = биометрия»;
   - условие Google про сайты, «likely to be accessed by individuals under the age of 18», — серьёзный риск для основной модели и вне России.

## 5. Не проверено (сводка)

- Цены и каталог Yandex AI Studio: сайт отдаёт капчу, цифры из выдачи поиска.
- Жива ли Gemma 3 27B в AI Studio после 15.05.2026.
- Есть ли Qwen3-VL или Alice AI VLM в AI Studio.
- Качество любой российской модели на лицах — нужен замер на 52 лицах.
- Где именно выдаётся «Access denied by security policy» и как Cloudflare сообщает страну для межзонного подзапроса воркера. Проверка — `aicolo:` в KV и вопрос в поддержку OpenRouter.
- Принимают ли модели GigaChat на cloud.ru изображения и что про персональные данные в условиях cloud.ru.
- Нынешний статус Google Cloud для клиентов из РФ (источник 2022 года).
- Юридические вопросы: биометрия, локализация при транзитной обработке, Cloudflare в цепочке.
- Цены GPU-хостингов в РФ для своего Qwen-VL.

## Источники (открыты 09.12.2026, кроме помеченных)

- OpenRouter:
  - https://openrouter.ai/terms
  - https://openrouter.ai/docs/guides/features/in-region-routing.md
  - https://openrouter.ai/docs/client-sdks/python/errors/forbiddenresponseerror.md
- Google:
  - https://ai.google.dev/gemini-api/docs/available-regions.md.txt
  - https://ai.google.dev/gemini-api/terms
  - https://ai.google.dev/gemma/prohibited_use_policy (переадресует на gemma.ai)
- Cloudflare:
  - https://developers.cloudflare.com/workers/configuration/placement/
  - https://developers.cloudflare.com/fundamentals/reference/http-headers/
- Новости:
  - https://techcrunch.com/2022/03/10/amazon-microsoft-and-google-have-suspended-cloud-sales-in-russia/
  - https://meduza.io/en/news/2026/08/14/gemini-s-vpn-workaround-stops-working-for-some-users-in-russia
- Яндекс:
  - https://yandex.com/legal/cloud_terms_yandex_ai_studio/en/
  - Цены и модели — только из выдачи поиска, страница не открылась (капча): https://aistudio.yandex.ru/docs/en/ai-studio/pricing и https://aistudio.yandex.ru/docs/en/ai-studio/concepts/generation/models.html
- Сбер и cloud.ru:
  - https://developers.sber.ru/docs/ru/gigachat/tariffs/legal-tariffs.md
  - https://developers.sber.ru/docs/ru/gigachat/tariffs/individual-tariffs.md
  - https://developers.sber.ru/docs/ru/gigachat/guides/working-with-files.md
  - https://developers.sber.ru/docs/ru/policies/gigachat-agreement/individuals
  - https://developers.sber.ru/docs/ru/gigachat/tariffs/commercial
  - https://cloud.ru/products/evolution-ai-factory/catalog-foundation-models
- Лицензии моделей (API Hugging Face):
  - https://huggingface.co/Qwen/Qwen3-VL-32B-Instruct
  - https://huggingface.co/Qwen/Qwen2.5-VL-32B-Instruct
  - https://huggingface.co/google/gemma-3-27b-it
- 152-ФЗ и РКН:
  - https://www.consultant.ru/document/cons_doc_LAW_61801/ (ст. 6, 11, 12, 18)
  - https://ppt.ru/columns/personalnyy-vopros/s-30-oktyabrya-deystvuet-novyy-perechen-stran-dlya-transgranichnoy-peredachi-pdn
  - https://ppt.ru/obzory/vstupaet-v-silu/prikaz-roskomnadzora-16-09-2026-253
  - https://its.1c.ru/db/content/newsclar/src/481252.htm
