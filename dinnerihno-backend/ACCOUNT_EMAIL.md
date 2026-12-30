# Kontomejl i Dinnerhino

## Inför driftsättning

Backend läser tre miljövariabler. Konfigurera dem bara i backendens miljö.
Spara aldrig API-nyckeln i Git, Vue eller en VITE-variabel.

| Variabel | Värde |
| --- | --- |
| `RESEND_API_KEY` | Resend-nyckel med sändningsbehörighet |
| `ACCOUNT_MAIL_FROM` | Avsändaradress på en verifierad domän i Resend |
| `ACCOUNT_PUBLIC_ORIGIN` | Frontendens HTTPS-adress, exempelvis `https://dinnerhino-project.netlify.app`, utan avslutande snedstreck |

Stäng av klickspårning för dessa mejl. Länkarna går till `/account-link` på frontendens domän.
Engångskoden ligger i URL-fragmentet och tas bort innan Vue Router startar.
Frontendens webbserver måste hantera direktbesök på både `/account-link` och
`/forgot-password` och vidarebefordra `/api/*` till backend.

Utan konfiguration skickas inga mejl. Begäran om ny verifieringslänk och glömt lösenord
ger HTTP 503. Nyregistrering sparar fortfarande en väntande adress. När mejlen är
konfigurerade kan aktiva användare begära en ny länk under **Mina sidor**.

## Data och kompatibilitet

Kontrollera schemat i en separat testmiljö före produktionssättning. Projektets
`spring.jpa.hibernate.ddl-auto=update` kan ändra schemat vid nästa start.
Tabellen `users` får sex kolumner som alla tillåter NULL.

| Kolumn | Typ | Krav |
| --- | --- | --- |
| `email` | varchar(254) | Unik, verifierad adress i gemener |
| `pending_email` | varchar(254) | Adress som väntar på verifiering |
| `verification_hash`, `reset_hash` | varchar(64) | Separat unikhetsvillkor på varje kolumn |
| `verification_expires_at`, `reset_expires_at` | timestamp with time zone | Giltighetstid för respektive engångskod |

Driftsätt frontend och backend samordnat. Äldre registreringsformulär saknar
`email` som nu krävs av `POST /api/users/create`. Befintliga konton behåller
användarnamn, lösenord, roll och aktiveringsstatus. Konton utan verifierad adress
behöver en annan redan behörig administratör eller separat återställning om de är utelåsta.

## Kontroll med testkonto och testbrevlåda

1. Välj **Skapa ny användare**, ange e-postadress och registrera kontot.
   Öppna länken inom 24 timmar och bekräfta med kontots lösenord.
   Kontot kräver fortfarande godkännande av administratör.
2. På ett aktivt konto, begär en ny adress under **Mina sidor**. Kontrollera
   att den gamla adressen gäller tills den nya verifieras.
3. Logga ut och använd **Glömt lösenordet?** med en okänd och en verifierad adress.
   Båda ska ge samma besked. Bara den verifierade adressen ska få en återställningslänk.
4. Välj ett nytt lösenord inom 15 minuter. Kontrollera att den använda länken
   avvisas, att en tidigare session upphör och att det nya lösenordet fungerar.
   Ett separat mejl ska bekräfta bytet utan att innehålla lösenordet.

## Driftgränser

Mejlkön, försöksgränserna och Spring Securitys sessionsregister finns i minnet
per backendinstans. En omstart kan tappa köade mejl. Vid flera instanser behövs
gemensam hantering av sessioner och försöksgränser. Begränsa också trafiken
vid proxyn om många besökare delar samma IP-adress mot backend.
