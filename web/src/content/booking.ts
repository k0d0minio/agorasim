import type { Localized } from "@/i18n/config";

/**
 * Copy for the paid booking flow on `/[locale]/reservar`.
 *
 * This file used to carry illustrative prices and a hardcoded August 2026
 * calendar so a design preview could read as real. Both are gone: prices come
 * from the catalogue (`experiences.price_cents`, set by the team), the calendar
 * comes from the `availability` table, and nothing here invents a commercial
 * fact any more.
 *
 * What is left is chrome — labels, the reassurances a payment page owes a
 * guest, and the error messages for the four ways a booking can fail between
 * choosing a day and paying for it.
 */
export const bookingContent = {
  title: { pt: "Reserve a sua experiência", en: "Book your experience" } as Localized,
  lead: {
    pt: "Escolha o dia, o grupo e os extras — e pague online em minutos. Sem esperas, sem trocas de emails.",
    en: "Pick your day, your group and your extras — and pay online in minutes. No waiting, no email back-and-forth.",
  } as Localized,

  labels: {
    yourDetails: { pt: "Os seus dados", en: "Your details" } as Localized,
    name: { pt: "Nome", en: "Name" } as Localized,
    email: { pt: "Email", en: "Email" } as Localized,
    phone: { pt: "Telefone", en: "Phone" } as Localized,
    message: { pt: "Alguma nota para nós?", en: "Anything we should know?" } as Localized,
    /** Appended after a field's own label, same convention as the quote form. */
    optional: { pt: "(opcional)", en: "(optional)" } as Localized,
    messagePlaceholder: {
      pt: "Alergias, aniversários, cadeira de bebé…",
      en: "Allergies, birthdays, a child seat…",
    } as Localized,

    experience: { pt: "A sua experiência", en: "Your experience" } as Localized,
    experienceHint: {
      pt: "Duas rotas, dois pontos de partida — escolha a sua.",
      en: "Two routes, two starting points — pick yours.",
    } as Localized,

    /**
     * The two halves of the price list, named as the price tables name them.
     *
     * An open group is priced per person, and per-person bookings on the same
     * departure share a car up to its seats (`lib/fleet.ts`). A private group
     * pays one figure and never shares its car.
     */
    mode: { pt: "Como querem ir?", en: "How would you like to go?" } as Localized,
    modePublic: { pt: "Grupo aberto", en: "Open group tour" } as Localized,
    modePublicHint: {
      pt: "Paga-se por pessoa. Outras pessoas podem juntar-se ao mesmo carro.",
      en: "Priced per person. Other guests can join the same car.",
    } as Localized,
    modePrivate: { pt: "Grupo privado", en: "Private group tour" } as Localized,
    modePrivateHint: {
      pt: "Um valor único para o grupo. O carro é só vosso, e é aqui que os complementos entram.",
      en: "One price for the whole group. The car is yours alone, and this is where the add-ons come in.",
    } as Localized,

    partySize: { pt: "Quem vem?", en: "Who's coming?" } as Localized,
    partyHint: {
      pt: "Todos contam para os lugares do carro — os bebés também. O calendário mostra os dias com carro disponível para o vosso grupo.",
      en: "Everyone counts towards the seats in the car — infants too. The calendar shows the days with a car free for your group.",
    } as Localized,
    /**
     * Under the steppers, where they stop. `{max}` is filled in from the fleet
     * so the sentence cannot drift from the ceiling it explains.
     */
    bigGroupNote: {
      pt: "Grupos até {max} pessoas reservam online.",
      en: "Groups of up to {max} book online.",
    } as Localized,
    /**
     * The same note when the price list stops the adults before the fleet's
     * ceiling (JAM-692): the tiers go to 12 adults, the cars to 14 guests.
     */
    adultsCapNote: {
      pt: "Online: até {adults} adultos, e até {max} pessoas com crianças e bebés.",
      en: "Online: up to {adults} adults, and up to {max} guests with children and infants.",
    } as Localized,
    bigGroupLink: {
      pt: "Somos mais? Fale connosco.",
      en: "More of you? Get in touch.",
    } as Localized,
    adults: { pt: "Adultos", en: "Adults" } as Localized,
    adultsHint: { pt: "13 anos ou mais", en: "Aged 13 or over" } as Localized,
    children: { pt: "Crianças", en: "Children" } as Localized,
    childrenHint: { pt: "Dos 4 aos 12 anos", en: "Aged 4 to 12" } as Localized,
    infants: { pt: "Bebés", en: "Infants" } as Localized,
    infantsHint: { pt: "Menos de 4 anos — grátis", en: "Under 4 — free" } as Localized,
    fewer: { pt: "Menos um", en: "One fewer" } as Localized,
    more: { pt: "Mais um", en: "One more" } as Localized,

    /**
     * The calendar step's own heading. Every other step on this form has one;
     * without it a guest moving by headings fell from "who's coming" straight
     * into "your details", with the whole calendar in between.
     */
    when: { pt: "Quando querem vir?", en: "When would you like to come?" } as Localized,

    /**
     * Shown to a guest whose basket was put back from the draft their own
     * browser kept, on a return to `/reservar` that carries the draft flag:
     * saying so is what makes a pre-filled form read as helpful rather than
     * uncanny. (Going back from the payment step needs no such line — the form
     * simply reappears as they left it.)
     */
    resumed: {
      pt: "Bem-vindo de volta — guardámos a sua escolha. Reveja os dados e conclua quando quiser.",
      en: "Welcome back — we kept your choices. Check them over and finish whenever you're ready.",
    } as Localized,

    slot: { pt: "Escolha a partida", en: "Pick your departure" } as Localized,
    slotHint: {
      pt: "Cada dia tem até duas partidas. Escolha o dia e depois a hora.",
      en: "Each day has up to two departures. Pick the day, then the time.",
    } as Localized,
    slotSoldOut: { pt: "Esgotada", en: "Sold out" } as Localized,

    addOns: { pt: "Complete o seu dia", en: "Complete your day" } as Localized,
    addOnsHint: {
      pt: "Paragens extra de sabores da região — disponíveis no grupo privado deste passeio.",
      en: "Extra stops for regional flavours — available on a private group tour of this route.",
    } as Localized,
    addOnsPublicNote: {
      pt: "Os complementos juntam-se apenas ao grupo privado — mude para \"Grupo privado\" para os adicionar.",
      en: "Add-ons join a private group tour only — switch to \"Private group tour\" to add them.",
    } as Localized,
    addOnMinAdults: {
      pt: "mín. {min} adultos",
      en: "min. {min} adults",
    } as Localized,
    addOnMinGuests: {
      pt: "mín. {min} pessoas à mesa",
      en: "min. {min} at the table",
    } as Localized,
    addOnClosedMonday: {
      pt: "encerra à segunda-feira",
      en: "closed on Mondays",
    } as Localized,
    perAdult: { pt: "por adulto", en: "per adult" } as Localized,

    summary: { pt: "Resumo da reserva", en: "Booking summary" } as Localized,
    perPerson: { pt: "por pessoa", en: "per person" } as Localized,
    total: { pt: "Total", en: "Total" } as Localized,
    people: { pt: "pessoas", en: "people" } as Localized,
    person: { pt: "pessoa", en: "person" } as Localized,
    noDate: { pt: "Sem data escolhida", en: "No date selected" } as Localized,
    privateGroup: { pt: "Grupo privado", en: "Private group" } as Localized,
    childrenLine: { pt: "Crianças (4–12)", en: "Children (4–12)" } as Localized,
    infantsLine: {
      pt: "Bebés — grátis, com lugar",
      en: "Infants — free, seat included",
    } as Localized,
    meetingPoint: { pt: "Ponto de encontro", en: "Meeting point" } as Localized,
    freeCancellation: {
      pt: "Cancelamento gratuito até 48h antes da experiência. Com mau tempo, reagendamos — ou reembolsamos em condições extremas.",
      en: "Free cancellation up to 48h before the experience. In bad weather we reschedule — or refund in extreme conditions.",
    } as Localized,

    pay: { pt: "Pagar e confirmar reserva", en: "Pay & confirm booking" } as Localized,
    paying: { pt: "A abrir o pagamento…", en: "Opening payment…" } as Localized,
    securePayment: {
      pt: "Pagamento seguro através da Stripe. Não guardamos os dados do seu cartão.",
      en: "Secure payment through Stripe. We never see or store your card details.",
    } as Localized,
    /** Shown only when the deployment is running against Stripe test keys. */
    testMode: {
      pt: "Modo de teste — nenhum pagamento real será cobrado.",
      en: "Test mode — no real payment will be taken.",
    } as Localized,
    /** How long the car is held while they are on the payment step. */
    holdNote: {
      pt: "Guardamos o vosso carro durante 15 minutos enquanto conclui o pagamento.",
      en: "We hold your car for 15 minutes while you complete the payment.",
    } as Localized,

    /**
     * The payment step — Stripe's form, shown in place of the booking form on
     * the same page, with the summary kept beside it and a way back.
     */
    paymentStep: { pt: "Pagamento", en: "Payment" } as Localized,
    paymentStepHint: {
      pt: "Introduza os dados de pagamento abaixo. Fica no nosso site do princípio ao fim.",
      en: "Enter your payment details below. You stay on our site from start to finish.",
    } as Localized,
    /** Back to the form; the car held for this attempt is released at once. */
    backToDetails: {
      pt: "Voltar e alterar a reserva",
      en: "Back to change the booking",
    } as Localized,
    paymentLoading: {
      pt: "A carregar o pagamento seguro…",
      en: "Loading secure payment…",
    } as Localized,
    /**
     * Stripe's form could not load — blocked script, lost connection. Never a
     * redirect to Stripe's own page in its place: the way out is back, or us.
     */
    paymentLoadFailed: {
      pt: "Não foi possível carregar o formulário de pagamento. Volte atrás e tente de novo, ou fale connosco e tratamos da reserva consigo.",
      en: "The payment form could not load. Go back and try again, or get in touch and we will book it with you.",
    } as Localized,
    contactUs: { pt: "Contactos", en: "Contact us" } as Localized,
  },

  errors: {
    name: { pt: "Indique o seu nome.", en: "Please enter your name." } as Localized,
    email: {
      pt: "Indique um email válido.",
      en: "Please enter a valid email address.",
    } as Localized,
    chooseDate: {
      pt: "Escolha um dia e uma partida no calendário.",
      en: "Please choose a day and a departure on the calendar.",
    } as Localized,
    partySize: {
      pt: "Indique quem vem — pelo menos um adulto.",
      en: "Tell us who's coming — at least one adult.",
    } as Localized,
    dayGone: {
      pt: "Essa partida deixou de estar disponível. Escolha outra, por favor.",
      en: "That departure is no longer available. Please choose another one.",
    } as Localized,
    /**
     * The car this group needs is already out on that departure — on either
     * tour, since the fleet is shared. A different day or a different
     * departure may well have one, so the message says to pick one rather
     * than sending them away.
     */
    carGone: {
      pt: "O carro para um grupo deste tamanho já está reservado nessa partida. Escolha outro dia ou outra hora, por favor.",
      en: "The car for a group your size is already booked on that departure. Please pick another day or time.",
    } as Localized,
    /**
     * Above what two drivers carry (14, JAM-692). Not a refusal — a
     * redirection: bigger groups are real business, worth a conversation
     * rather than an error.
     */
    groupTooLarge: {
      pt: "Um grupo deste tamanho não cabe numa partida online — fale connosco e organizamos tudo à medida.",
      en: "A group this size doesn't fit an online departure — get in touch and we'll arrange it for you.",
    } as Localized,
    minAdults: {
      pt: "Esta opção precisa de mais adultos do que os indicados — veja os mínimos junto de cada escolha.",
      en: "This option needs more adults than you've set — see the minimums shown beside each choice.",
    } as Localized,
    addOnUnavailable: {
      pt: "Um dos complementos escolhidos não está disponível nesta combinação de dia e grupo.",
      en: "One of the chosen add-ons isn't available for this day and group.",
    } as Localized,
    /**
     * Payments are off, or the experience has no price yet. One message for
     * both, because from the guest's side they are the same situation and the
     * same next step: send the enquiry instead and we will arrange it.
     */
    paymentsOff: {
      pt: "Neste momento não é possível pagar online. Envie-nos o pedido e tratamos da sua reserva consigo.",
      en: "Online payment isn't available right now. Send us your request and we'll arrange the booking with you.",
    } as Localized,
    rateLimited: {
      pt: "Recebemos vários pedidos seus. Aguarde alguns minutos antes de tentar novamente.",
      en: "We've had several attempts from you. Please wait a few minutes before trying again.",
    } as Localized,
    generic: {
      pt: "Não foi possível iniciar o pagamento. Tente novamente.",
      en: "We couldn't start the payment. Please try again.",
    } as Localized,
  },

  /** The page the guest lands on after paying. */
  confirmation: {
    title: { pt: "Reserva confirmada", en: "Booking confirmed" } as Localized,
    lead: {
      pt: "Obrigado! O pagamento foi recebido e a sua reserva está confirmada.",
      en: "Thank you! Your payment went through and your booking is confirmed.",
    } as Localized,
    emailNote: {
      pt: "Enviámos a confirmação para o seu email, com a partida e o ponto de encontro. Qualquer dúvida antes do dia, é só responder.",
      en: "We've emailed you the confirmation, with your departure and the meeting point. Any questions before the day, just reply.",
    } as Localized,
    reference: { pt: "Referência", en: "Reference" } as Localized,

    /**
     * Payment taken, confirmation not recorded yet — the webhook is in flight,
     * or the payment method settles later (Multibanco). Never says "failed":
     * their money has left and telling them otherwise would be wrong.
     */
    pendingTitle: { pt: "A confirmar o pagamento", en: "Confirming your payment" } as Localized,
    pendingLead: {
      pt: "Recebemos o seu pedido e estamos a confirmar o pagamento. Receberá um email assim que estiver tudo certo — normalmente em poucos minutos.",
      en: "We've got your booking and we're confirming the payment. You'll get an email as soon as it's done — usually within a few minutes.",
    } as Localized,

    /**
     * Paid, but after the booking had expired and could not be confirmed
     * (JAM-697). Says what the guest's email says, in the same words where it
     * can: the money arrived, the tour is not confirmed yet, the team will be
     * in touch about another date or a refund.
     */
    latePaymentTitle: {
      pt: "Recebemos o seu pagamento",
      en: "We received your payment",
    } as Localized,
    latePaymentLead: {
      pt: "O pagamento chegou depois de a reserva ter expirado, por isso ainda não conseguimos confirmar o passeio. A nossa equipa vai contactá-lo em breve para encontrar outra data ou devolver o valor pago. Enviámos-lhe também um email com estes detalhes.",
      en: "Your payment arrived after your booking had expired, so we could not yet confirm your tour. Our team will contact you shortly to find another date or refund your payment. We have also sent you an email with these details.",
    } as Localized,

    /** Landed here with a session we cannot resolve. */
    unknownTitle: { pt: "Não encontrámos essa reserva", en: "We couldn't find that booking" } as Localized,
    unknownLead: {
      pt: "Se pagou e não recebeu confirmação, fale connosco e resolvemos já.",
      en: "If you paid and haven't had a confirmation, get in touch and we'll sort it out straight away.",
    } as Localized,

    backHome: { pt: "Voltar ao início", en: "Back to the homepage" } as Localized,
    contactUs: { pt: "Falar connosco", en: "Get in touch" } as Localized,
  },

  /**
   * The guest's own cancel link — `/[locale]/reserva/cancelar/<token>`.
   *
   * Every string a guest can be shown on that page lives here, including the
   * ones for the paths where nothing happens: an expired link, a booking inside
   * the 48 hours, a refund Stripe refused. A page reached from an email, by
   * somebody who may be about to lose a day out, is the last place to fall back
   * on an untranslated default.
   *
   * **The window is stated, never implied.** Both the open and the closed panel
   * name the deadline as a date and a time, because "48 hours" is a rule and
   * "quinta-feira, 13 de agosto, 10h00" is an answer.
   */
  cancellation: {
    title: { pt: "Cancelar a sua reserva", en: "Cancel your booking" } as Localized,
    lead: {
      pt: "Confirme os dados abaixo. O cancelamento é gratuito e devolvemos o valor total.",
      en: "Check the details below. Cancelling is free and we return the full amount.",
    } as Localized,
    detailsHeading: { pt: "A sua reserva", en: "Your booking" } as Localized,

    /** Names the boundary rather than restating the rule. */
    deadlineNote: {
      pt: "Pode cancelar sem custos até {deadline}.",
      en: "You can cancel free of charge until {deadline}.",
    } as Localized,
    refundNote: {
      pt: "Devolvemos {amount} ao mesmo cartão ou método com que pagou. O banco costuma demorar 5 a 10 dias úteis a mostrar o valor.",
      en: "We return {amount} to the same card or method you paid with. Banks usually take 5–10 working days to show it.",
    } as Localized,

    /**
     * Step one. Destructive and deliberately not the primary button — the
     * confirmation panel below is what actually cancels.
     */
    start: { pt: "Cancelar reserva", en: "Cancel booking" } as Localized,

    /** Step two: the confirmation. "Manter" is the default, as HIG asks. */
    confirmTitle: {
      pt: "Cancelar mesmo esta reserva?",
      en: "Cancel this booking for good?",
    } as Localized,
    confirmBody: {
      pt: "O lugar volta a ficar disponível e não é possível desfazer. Se só quer mudar de dia, fale connosco — remarcamos sem custos.",
      en: "The seat goes back on sale and this can't be undone. If you only want to move day, talk to us — we'll rebook you at no cost.",
    } as Localized,
    keep: { pt: "Manter reserva", en: "Keep booking" } as Localized,
    confirm: { pt: "Sim, cancelar", en: "Yes, cancel" } as Localized,
    cancelling: { pt: "A cancelar…", en: "Cancelling…" } as Localized,

    /** Done. */
    doneTitle: { pt: "Reserva cancelada", en: "Booking cancelled" } as Localized,
    doneLead: {
      pt: "Está tratado. Enviámos a confirmação para o seu email.",
      en: "That's done. We've emailed you the confirmation.",
    } as Localized,
    doneRefund: {
      pt: "Reembolso de {amount} enviado para o método com que pagou.",
      en: "A refund of {amount} is on its way back to the method you paid with.",
    } as Localized,

    /**
     * Inside 48 hours. Not a refusal — a redirection to the two people who can
     * decide: the team cancels for weather and for goodwill regardless of the
     * clock (see `app/admin/sales/actions.ts`), and this is how a guest reaches
     * them.
     */
    tooLateTitle: {
      pt: "Já estamos a menos de 48 horas da partida",
      en: "Your departure is less than 48 hours away",
    } as Localized,
    tooLateBody: {
      pt: "O cancelamento gratuito online terminou em {deadline}, por isso esta página já não pode tratar disso. Ligue-nos ou mande mensagem — falamos consigo e vemos o que é possível.",
      en: "Free online cancellation closed at {deadline}, so this page can no longer do it. Call or message us — we'll talk it through and see what we can do.",
    } as Localized,
    contactHeading: { pt: "Fale connosco", en: "Talk to us" } as Localized,
    whatsApp: { pt: "WhatsApp", en: "WhatsApp" } as Localized,

    /**
     * One neutral page for every link that does not resolve: unknown, spent,
     * revoked, or pointing at a booking that is already over. Says nothing
     * about which, because saying which would turn this page into an oracle for
     * whoever is guessing tokens.
     */
    unknownTitle: {
      pt: "Este link já não está ativo",
      en: "This link is no longer active",
    } as Localized,
    unknownBody: {
      pt: "Pode já ter sido usado, ou a reserva pode ter sido tratada connosco. Se precisar de alguma coisa, fale connosco e resolvemos.",
      en: "It may already have been used, or the booking may have been handled with us. If you need anything, get in touch and we'll sort it out.",
    } as Localized,

    /**
     * A throttled lookup, not a dead link — a guest on shared venue Wi-Fi or
     * a carrier's CGNAT can trip this without their booking ever changing.
     */
    throttledTitle: {
      pt: "Demasiadas tentativas",
      en: "Too many attempts",
    } as Localized,
    throttledBody: {
      pt: "Recebemos vários pedidos desta ligação. Aguarde alguns minutos e tente novamente.",
      en: "We've had several requests from this connection. Please wait a few minutes and try again.",
    } as Localized,

    errors: {
      rateLimited: {
        pt: "Recebemos vários pedidos seus. Aguarde alguns minutos antes de tentar novamente.",
        en: "We've had several attempts from you. Please wait a few minutes before trying again.",
      } as Localized,
      /**
       * The booking is cancelled and the seat is free; only the money is
       * outstanding. Deliberately precise — "something went wrong" would have a
       * guest press cancel again on a booking that no longer exists, and wonder
       * where their money went.
       */
      refundFailed: {
        pt: "A reserva foi cancelada, mas o reembolso não passou à primeira. Já estamos a tratar disso e entramos em contacto — se preferir, ligue-nos.",
        en: "Your booking is cancelled, but the refund didn't go through first time. We're on it and will be in touch — or call us if you'd rather.",
      } as Localized,
      generic: {
        pt: "Não foi possível cancelar agora. Tente novamente ou fale connosco.",
        en: "We couldn't cancel that just now. Please try again, or get in touch.",
      } as Localized,
    },
  },
} as const;
