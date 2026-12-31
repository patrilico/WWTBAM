/* On-screen wording for the display and audience pages, chosen by the question bank's language. */
(function () {
  'use strict';

  var TEXT = {
    en: {
      question: 'Question', of: 'of', banked: 'Banked', forFun: 'For fun', funNote: 'Nothing more to win, just enjoy it',
      guaranteed: 'is guaranteed', noMilestone: 'No milestone secured yet', finalQuestion: 'The final question', milestoneQuestion: 'A milestone question',
      phone: 'Phone a Friend', audience: 'Ask the Audience', fifty: '50:50', doubleDip: 'Double Dip',
      connecting: 'Connecting your friend…', clockRunning: 'The clock is running', timeUp: 'Time is up',
      voteNow: 'Vote now', votesIn: 'votes in', polling: 'Polling the studio audience…', pollTitle: 'Studio audience poll',
      noVotes: 'No votes were received', vote: 'vote', votes: 'votes',
      didYouKnow: 'Did you know?', source: 'Source:',
      milestone: 'Milestone reached', guaranteedWord: 'guaranteed',
      paused: 'Paused', pausedNote: 'The show will continue shortly',
      contestant: 'Our contestant', gameOver: 'Game over',
      wonKicker: 'The summit is yours', wonSub: 'has answered every question',
      lostKicker: 'End of the climb', lostSub: 'goes home with',
      walkedKicker: 'A wise retreat', walkedSub: 'walks away with',
      funKicker: 'Just for fun', funSub: 'played on to the top, and still goes home with',
      runShow: 'Run the show',
      standBy: 'Stand by. Voting opens when the contestant asks the audience.',
      voteReceived: 'Vote received. You can change it until voting closes.',
      votingClosed: 'Voting closed. Here is how the room voted.', castVote: 'Cast your vote now', votingPaused: 'Voting is paused', reconnecting: 'Reconnecting…'
    },
    it: {
      question: 'Domanda', of: 'di', banked: 'Montepremi', forFun: 'Per gioco', funNote: 'Non c’è più nulla da vincere, divertiti',
      guaranteed: 'è garantito', noMilestone: 'Nessun traguardo raggiunto', finalQuestion: 'L’ultima domanda', milestoneQuestion: 'Una domanda traguardo',
      phone: 'Telefonata a un amico', audience: 'Aiuto del pubblico', fifty: '50:50', doubleDip: 'Doppia chance',
      connecting: 'Contatto il tuo amico…', clockRunning: 'Il tempo scorre', timeUp: 'Tempo scaduto',
      voteNow: 'Vota ora', votesIn: 'voti', polling: 'Il pubblico in studio sta votando…', pollTitle: 'Sondaggio del pubblico in studio',
      noVotes: 'Nessun voto ricevuto', vote: 'voto', votes: 'voti',
      didYouKnow: 'Lo sapevi?', source: 'Fonte:',
      milestone: 'Traguardo raggiunto', guaranteedWord: 'garantito',
      paused: 'In pausa', pausedNote: 'Lo spettacolo riprenderà a breve',
      contestant: 'Il nostro concorrente', gameOver: 'Fine del gioco',
      wonKicker: 'La vetta è tua', wonSub: 'ha risposto a tutte le domande',
      lostKicker: 'Fine della scalata', lostSub: 'torna a casa con',
      walkedKicker: 'Un ritiro saggio', walkedSub: 'si ritira con',
      funKicker: 'Solo per gioco', funSub: 'ha giocato fino in cima e torna comunque a casa con',
      runShow: 'Gestisci lo show',
      standBy: 'Attendi. Il voto si apre quando il concorrente chiede aiuto al pubblico.',
      voteReceived: 'Voto ricevuto. Puoi cambiarlo finché il voto non si chiude.',
      votingClosed: 'Votazione chiusa. Ecco come ha votato la sala.', castVote: 'Vota adesso', votingPaused: 'Il voto è in pausa', reconnecting: 'Riconnessione…'
    }
  };

  /** Looks a phrase up for a language code, falling back to English. */
  window.Game.t = function (lang, key) {
    return (TEXT[lang] && TEXT[lang][key]) || TEXT.en[key] || key;
  };
})();
