// Guest-screen languages. Dish names and descriptions stay as the restaurant typed them;
// buttons, headings, messages and the usual category names are translated.
// To add a language: add it to LANGS and give it a block in T (missing words fall back to English).
import { useCallback, useState } from 'react';

export const LANGS = [
  ['en', 'English'], ['hi', 'हिन्दी'], ['te', 'తెలుగు'], ['ta', 'தமிழ்'],
];

const T = {
  en: {
    tb_INACTIVE: 'Inactive', tb_OPENED: 'Opened', tb_ACTIVE: 'Active', tb_BILL_REQUESTED: 'Bill requested', tb_PAID: 'Paid', os_PENDING: 'Pending', os_ACCEPTED: 'Accepted', os_PREPARING: 'Preparing', os_PREPARED: 'Prepared', os_READY: 'Ready', os_SERVED: 'Served', os_REJECTED: 'Rejected', os_CANCELLED: 'Cancelled',
    welcome: 'Welcome to', table: 'Table {n}', yourWaiter: 'Your waiter: {name}',
    tabMenu: 'Menu', tabOrders: 'My orders', tabBill: 'Bill',
    search: 'Search dishes, e.g. biryani', clearSearch: 'Clear search', noMatch: 'No dishes match "{q}".',
    mostLoved: 'Most loved here', chefsPick: "Chef's pick", heroLine: 'Hot & fresh from our kitchen',
    addToOrder: 'Add to order', addedN: 'Added · {n} in cart', popular: 'Popular right now',
    add: 'Add', soldOut: 'Sold out', onlyLeft: 'Only {n} left', customisable: 'Customisable', inCart: '{n} in cart',
    noOrders: 'No orders yet. Pick something from the menu.', order: 'Order #{n}', cancelOrder: 'Cancel this order',
    callWaiter: 'Call waiter', orderMore: 'Order more', requestBill: 'Request bill',
    preparingBill: 'Your waiter is preparing the bill…', tapRequestBill: 'Tap "Request bill" when you are ready to pay.',
    items: '{n} item', itemsMany: '{n} items', viewCart: 'View cart', yourOrder: 'Your order · Table {n}',
    noteKitchen: 'Note for kitchen (e.g. less spicy)', total: 'Total',
    waiterConfirms: 'Your waiter will confirm this order at your table before the kitchen starts cooking.',
    placeOrder: 'Place order', sending: 'Sending…',
    billRequested: 'Bill requested. {name} will bring it shortly.', yourWaiterName: 'Your waiter',
    paymentReceived: 'Payment received. Thank you!',
    orderingClosed: "Ordering is closed because the bill was requested. Ask your waiter if you'd like to add something.",
    choose: 'Choose', required: 'Required', optional: 'Optional', pickAny: 'Pick any', addPrice: 'Add · {price}', remove: 'Remove',
    offer: 'Offer', offersNow: 'Offers running now',
    payUpi: 'Pay {amount} with UPI', payUpiHint: 'Opens GPay, PhonePe, Paytm or any UPI app with the amount filled in.',
    showQr: 'Show UPI QR code', hideQr: 'Hide QR code', scanQr: 'Scan with any UPI app', paidUpi: "I've paid by UPI",
    upiWaiting: 'Thanks! Your waiter will check the payment and confirm it.', orPayWaiter: 'Or pay your waiter by cash or card.',
    sent: 'Order #{n} sent! {name} will confirm it at your table.',
    calledWaiter: 'Your waiter has been called', billRequestedOk: 'Bill requested. Your waiter is on the way.', cancelled: 'Order cancelled',
    billReady: 'Your bill is ready', cartKept: 'Your cart from earlier is still here. Tap "View cart" to place the order.',
    language: 'Language',
    // thank-you screen
    tyHope: 'We hope you enjoyed your meal at {name}.', tyClosed: 'Table {n} is now closed. Come back soon!', newOrder: 'Start a new order',
    rateTitle: 'How was your visit?', rateHint: 'Tap the stars', rateComment: 'Anything we can do better? (optional)',
    rateSend: 'Send rating', rateThanks: 'Thank you for your feedback!', rateStars: '{n} of 5 stars',
    googleAsk: 'Would you share it on Google too? It helps other diners find us.', googleBtn: 'Review us on Google', googleCopied: 'Your comment is copied. Paste it on Google.',
    // order steps
    st_PENDING: 'Order received, waiting for your waiter to confirm', st_ACCEPTED: 'Confirmed, sent to the kitchen',
    st_PREPARING: 'The kitchen is preparing your food', st_PREPARED: 'Food preparation completed',
    st_READY: 'Ready, your waiter is bringing it', st_SERVED: 'Served. Enjoy your meal!',
    st_REJECTED: 'Sorry, the kitchen could not make this order', st_CANCELLED: 'Cancelled',
    // guest pages (redesign)
    cartLead: 'Check your dishes, add a note for the kitchen, then place your order.', close: 'Close', addNote: 'Add a note',
    kitchenNote: 'Instructions for the kitchen', subtotal: 'Subtotal', ordersLead: 'Track your orders at Table {n}.',
    placedAt: 'Placed at {time}', stReceived: 'Received', stConfirmed: 'Confirmed', orderedItems: 'Ordered items ({n})',
    orderTotal: 'Order total', qty: 'Qty {n}', yourBill: 'Your bill', billLead: 'A quick summary of your meal at {name}.',
    tyTitle: 'Thank you for visiting!', feedbackLabel: 'Share your feedback', browseMenu: 'Browse the menu',
    tdReceived: "We've got your order.", tdConfirmed: 'Your waiter checks it and sends it to the kitchen.', tdPreparing: 'Our chefs cook your dishes fresh.', tdReady: 'The kitchen plates your dishes for serving.', tdServed: 'Your waiter brings the food to your table.',
    tyOrder: 'Your order', tyDone: 'Completed', tyPaid: 'Total paid', tyDineIn: 'Dine-in',
  },
  hi: {
    tb_INACTIVE: 'खाली', tb_OPENED: 'खुला', tb_ACTIVE: 'सक्रिय', tb_BILL_REQUESTED: 'बिल माँगा', tb_PAID: 'भुगतान हुआ', os_PENDING: 'बाकी', os_ACCEPTED: 'पक्का', os_PREPARING: 'बन रहा है', os_PREPARED: 'बन गया', os_READY: 'तैयार', os_SERVED: 'परोसा गया', os_REJECTED: 'अस्वीकार', os_CANCELLED: 'रद्द',
    welcome: 'स्वागत है', table: 'टेबल {n}', yourWaiter: 'आपके वेटर: {name}',
    tabMenu: 'मेन्यू', tabOrders: 'मेरे ऑर्डर', tabBill: 'बिल',
    search: 'डिश खोजें, जैसे बिरयानी', clearSearch: 'खोज साफ़ करें', noMatch: '"{q}" से कोई डिश नहीं मिली।',
    mostLoved: 'सबसे पसंदीदा', chefsPick: 'शेफ़ की पसंद', heroLine: 'हमारी रसोई से गरमा-गरम',
    addToOrder: 'ऑर्डर में जोड़ें', addedN: 'जोड़ा गया · कार्ट में {n}', popular: 'अभी लोकप्रिय',
    add: 'जोड़ें', soldOut: 'ख़त्म', onlyLeft: 'सिर्फ़ {n} बचे', customisable: 'अपने हिसाब से', inCart: 'कार्ट में {n}',
    noOrders: 'अभी कोई ऑर्डर नहीं। मेन्यू से कुछ चुनें।', order: 'ऑर्डर #{n}', cancelOrder: 'यह ऑर्डर रद्द करें',
    callWaiter: 'वेटर बुलाएँ', orderMore: 'और ऑर्डर करें', requestBill: 'बिल माँगें',
    preparingBill: 'आपके वेटर बिल तैयार कर रहे हैं…', tapRequestBill: 'भुगतान के लिए तैयार हों तो "बिल माँगें" दबाएँ।',
    items: '{n} आइटम', itemsMany: '{n} आइटम', viewCart: 'कार्ट देखें', yourOrder: 'आपका ऑर्डर · टेबल {n}',
    noteKitchen: 'रसोई के लिए नोट (जैसे कम तीखा)', total: 'कुल',
    waiterConfirms: 'रसोई में बनना शुरू होने से पहले आपके वेटर टेबल पर यह ऑर्डर पक्का करेंगे।',
    placeOrder: 'ऑर्डर भेजें', sending: 'भेज रहे हैं…',
    billRequested: 'बिल माँगा गया। {name} जल्द ही लाएँगे।', yourWaiterName: 'आपके वेटर',
    paymentReceived: 'भुगतान मिल गया। धन्यवाद!',
    orderingClosed: 'बिल माँगने के बाद ऑर्डर बंद है। कुछ और चाहिए तो वेटर से कहें।',
    choose: 'चुनें', required: 'ज़रूरी', optional: 'वैकल्पिक', pickAny: 'कोई भी चुनें', addPrice: 'जोड़ें · {price}', remove: 'हटाएँ',
    offer: 'ऑफ़र', offersNow: 'अभी चल रहे ऑफ़र',
    payUpi: 'UPI से {amount} भरें', payUpiHint: 'GPay, PhonePe, Paytm या कोई भी UPI ऐप रकम भरकर खुलेगा।',
    showQr: 'UPI QR कोड दिखाएँ', hideQr: 'QR कोड छिपाएँ', scanQr: 'किसी भी UPI ऐप से स्कैन करें', paidUpi: 'मैंने UPI से भर दिया',
    upiWaiting: 'धन्यवाद! आपके वेटर भुगतान जाँचकर पक्का करेंगे।', orPayWaiter: 'या वेटर को नकद या कार्ड से भुगतान करें।',
    sent: 'ऑर्डर #{n} भेजा गया! {name} टेबल पर पक्का करेंगे।',
    calledWaiter: 'वेटर को बुलाया गया', billRequestedOk: 'बिल माँगा गया। वेटर आ रहे हैं।', cancelled: 'ऑर्डर रद्द हुआ',
    billReady: 'आपका बिल तैयार है', cartKept: 'आपका पिछला कार्ट यहीं है। ऑर्डर भेजने के लिए "कार्ट देखें" दबाएँ।',
    language: 'भाषा',
    tyHope: 'उम्मीद है {name} में आपका खाना अच्छा लगा।', tyClosed: 'टेबल {n} अब बंद है। फिर आइए!', newOrder: 'नया ऑर्डर शुरू करें',
    rateTitle: 'आपका अनुभव कैसा रहा?', rateHint: 'सितारे दबाएँ', rateComment: 'हम क्या बेहतर करें? (वैकल्पिक)',
    rateSend: 'रेटिंग भेजें', rateThanks: 'आपकी राय के लिए धन्यवाद!', rateStars: '5 में से {n} सितारे',
    googleAsk: 'क्या आप इसे Google पर भी साझा करेंगे? इससे दूसरे लोग हमें ढूँढ पाते हैं।', googleBtn: 'Google पर रिव्यू दें', googleCopied: 'आपकी टिप्पणी कॉपी हो गई है। इसे Google पर पेस्ट करें।',
    st_PENDING: 'ऑर्डर मिला, वेटर के पक्का करने का इंतज़ार', st_ACCEPTED: 'पक्का हुआ, रसोई भेजा गया',
    st_PREPARING: 'रसोई में आपका खाना बन रहा है', st_PREPARED: 'खाना बनकर तैयार',
    st_READY: 'तैयार, वेटर ला रहे हैं', st_SERVED: 'परोसा गया। खाने का आनंद लें!',
    st_REJECTED: 'माफ़ कीजिए, रसोई यह ऑर्डर नहीं बना सकी', st_CANCELLED: 'रद्द',
    cartLead: 'अपनी डिश जाँचें, रसोई के लिए नोट जोड़ें, फिर ऑर्डर भेजें।', close: 'बंद करें', addNote: 'नोट जोड़ें',
    kitchenNote: 'रसोई के लिए निर्देश', subtotal: 'उप-योग', ordersLead: 'टेबल {n} के अपने ऑर्डर यहाँ देखें।',
    placedAt: '{time} पर दिया गया', stReceived: 'मिल गया', stConfirmed: 'पक्का', orderedItems: 'ऑर्डर किए आइटम ({n})',
    orderTotal: 'ऑर्डर का कुल', qty: 'मात्रा {n}', yourBill: 'आपका बिल', billLead: '{name} में आपके खाने का सार।',
    tyTitle: 'आने के लिए धन्यवाद!', feedbackLabel: 'अपनी राय बताएँ', browseMenu: 'मेन्यू देखें',
    tdReceived: 'हमें आपका ऑर्डर मिल गया है।', tdConfirmed: 'वेटर इसे जाँचकर किचन में भेजते हैं।', tdPreparing: 'हमारे शेफ़ आपके व्यंजन ताज़ा बनाते हैं।', tdReady: 'किचन आपके व्यंजन परोसने के लिए सजाता है।', tdServed: 'वेटर खाना आपकी टेबल पर लाते हैं।',
    tyOrder: 'आपका ऑर्डर', tyDone: 'पूरा हुआ', tyPaid: 'कुल भुगतान', tyDineIn: 'डाइन-इन',
  },
  te: {
    tb_INACTIVE: 'ఖాళీ', tb_OPENED: 'తెరిచారు', tb_ACTIVE: 'యాక్టివ్', tb_BILL_REQUESTED: 'బిల్లు అడిగారు', tb_PAID: 'చెల్లించారు', os_PENDING: 'పెండింగ్', os_ACCEPTED: 'ధృవీకరించారు', os_PREPARING: 'తయారవుతోంది', os_PREPARED: 'తయారైంది', os_READY: 'సిద్ధం', os_SERVED: 'వడ్డించారు', os_REJECTED: 'తిరస్కరించారు', os_CANCELLED: 'రద్దయింది',
    welcome: 'స్వాగతం', table: 'టేబుల్ {n}', yourWaiter: 'మీ వెయిటర్: {name}',
    tabMenu: 'మెనూ', tabOrders: 'నా ఆర్డర్లు', tabBill: 'బిల్లు',
    search: 'వంటకాలు వెతకండి, ఉదా. బిర్యానీ', clearSearch: 'వెతుకుట తీసివేయండి', noMatch: '"{q}" కు సరిపోయే వంటకాలు లేవు.',
    mostLoved: 'అందరికీ ఇష్టమైనది', chefsPick: 'చెఫ్ ఎంపిక', heroLine: 'మా వంటగది నుండి వేడి వేడిగా',
    addToOrder: 'ఆర్డర్‌కు జోడించండి', addedN: 'జోడించారు · కార్ట్‌లో {n}', popular: 'ఇప్పుడు ప్రాచుర్యంలో',
    add: 'జోడించు', soldOut: 'అయిపోయింది', onlyLeft: '{n} మాత్రమే ఉన్నాయి', customisable: 'మీకు నచ్చినట్టు', inCart: 'కార్ట్‌లో {n}',
    noOrders: 'ఇంకా ఆర్డర్లు లేవు. మెనూ నుండి ఎంచుకోండి.', order: 'ఆర్డర్ #{n}', cancelOrder: 'ఈ ఆర్డర్ రద్దు చేయండి',
    callWaiter: 'వెయిటర్‌ను పిలవండి', orderMore: 'ఇంకా ఆర్డర్ చేయండి', requestBill: 'బిల్లు అడగండి',
    preparingBill: 'మీ వెయిటర్ బిల్లు సిద్ధం చేస్తున్నారు…', tapRequestBill: 'చెల్లించడానికి సిద్ధమైనప్పుడు "బిల్లు అడగండి" నొక్కండి.',
    items: '{n} ఐటమ్', itemsMany: '{n} ఐటమ్స్', viewCart: 'కార్ట్ చూడండి', yourOrder: 'మీ ఆర్డర్ · టేబుల్ {n}',
    noteKitchen: 'వంటగదికి సూచన (ఉదా. తక్కువ కారం)', total: 'మొత్తం',
    waiterConfirms: 'వంట మొదలయ్యే ముందు మీ వెయిటర్ టేబుల్ వద్ద ఈ ఆర్డర్‌ను ధృవీకరిస్తారు.',
    placeOrder: 'ఆర్డర్ పంపండి', sending: 'పంపుతున్నాం…',
    billRequested: 'బిల్లు అడిగారు. {name} త్వరలో తెస్తారు.', yourWaiterName: 'మీ వెయిటర్',
    paymentReceived: 'చెల్లింపు అందింది. ధన్యవాదాలు!',
    orderingClosed: 'బిల్లు అడిగినందున ఆర్డర్ మూసివేయబడింది. ఇంకేమైనా కావాలంటే వెయిటర్‌ను అడగండి.',
    choose: 'ఎంచుకోండి', required: 'తప్పనిసరి', optional: 'ఐచ్ఛికం', pickAny: 'ఏవైనా ఎంచుకోండి', addPrice: 'జోడించు · {price}', remove: 'తీసివేయి',
    offer: 'ఆఫర్', offersNow: 'ఇప్పుడు నడుస్తున్న ఆఫర్లు',
    payUpi: 'UPI తో {amount} చెల్లించండి', payUpiHint: 'GPay, PhonePe, Paytm లేదా ఏ UPI యాప్ అయినా మొత్తంతో తెరుచుకుంటుంది.',
    showQr: 'UPI QR కోడ్ చూపించు', hideQr: 'QR కోడ్ దాచు', scanQr: 'ఏ UPI యాప్‌తో అయినా స్కాన్ చేయండి', paidUpi: 'నేను UPI తో చెల్లించాను',
    upiWaiting: 'ధన్యవాదాలు! మీ వెయిటర్ చెల్లింపును తనిఖీ చేసి ధృవీకరిస్తారు.', orPayWaiter: 'లేదా వెయిటర్‌కు నగదు లేదా కార్డుతో చెల్లించండి.',
    sent: 'ఆర్డర్ #{n} పంపబడింది! {name} టేబుల్ వద్ద ధృవీకరిస్తారు.',
    calledWaiter: 'వెయిటర్‌ను పిలిచాం', billRequestedOk: 'బిల్లు అడిగారు. వెయిటర్ వస్తున్నారు.', cancelled: 'ఆర్డర్ రద్దయింది',
    billReady: 'మీ బిల్లు సిద్ధం', cartKept: 'మీ పాత కార్ట్ ఇక్కడే ఉంది. ఆర్డర్ పంపడానికి "కార్ట్ చూడండి" నొక్కండి.',
    language: 'భాష',
    tyHope: '{name} లో మీ భోజనం నచ్చిందని ఆశిస్తున్నాం.', tyClosed: 'టేబుల్ {n} ఇప్పుడు మూసివేయబడింది. మళ్ళీ రండి!', newOrder: 'కొత్త ఆర్డర్ మొదలుపెట్టండి',
    rateTitle: 'మీ అనుభవం ఎలా ఉంది?', rateHint: 'నక్షత్రాలు నొక్కండి', rateComment: 'మేము ఏమి మెరుగుపరచాలి? (ఐచ్ఛికం)',
    rateSend: 'రేటింగ్ పంపండి', rateThanks: 'మీ అభిప్రాయానికి ధన్యవాదాలు!', rateStars: '5 లో {n} నక్షత్రాలు',
    googleAsk: 'దీన్ని Google లో కూడా పంచుకుంటారా? ఇతరులు మమ్మల్ని కనుగొనడానికి ఇది సహాయపడుతుంది.', googleBtn: 'Google లో రివ్యూ ఇవ్వండి', googleCopied: 'మీ వ్యాఖ్య కాపీ అయింది. దాన్ని Google లో పేస్ట్ చేయండి.',
    st_PENDING: 'ఆర్డర్ అందింది, వెయిటర్ ధృవీకరణ కోసం వేచి ఉంది', st_ACCEPTED: 'ధృవీకరించారు, వంటగదికి పంపారు',
    st_PREPARING: 'వంటగదిలో మీ ఆహారం తయారవుతోంది', st_PREPARED: 'ఆహారం తయారైంది',
    st_READY: 'సిద్ధం, మీ వెయిటర్ తెస్తున్నారు', st_SERVED: 'వడ్డించాం. ఆనందంగా తినండి!',
    st_REJECTED: 'క్షమించండి, వంటగది ఈ ఆర్డర్ చేయలేకపోయింది', st_CANCELLED: 'రద్దయింది',
    cartLead: 'మీ వంటకాలు చూసుకోండి, వంటగదికి సూచన రాయండి, తర్వాత ఆర్డర్ పంపండి.', close: 'మూసివేయి', addNote: 'సూచన జోడించు',
    kitchenNote: 'వంటగదికి సూచనలు', subtotal: 'ఉప మొత్తం', ordersLead: 'టేబుల్ {n} లో మీ ఆర్డర్లను ఇక్కడ చూడండి.',
    placedAt: '{time} కి ఇచ్చారు', stReceived: 'అందింది', stConfirmed: 'ధృవీకరించారు', orderedItems: 'ఆర్డర్ చేసిన ఐటమ్స్ ({n})',
    orderTotal: 'ఆర్డర్ మొత్తం', qty: 'సంఖ్య {n}', yourBill: 'మీ బిల్లు', billLead: '{name} లో మీ భోజనం సారాంశం.',
    tyTitle: 'వచ్చినందుకు ధన్యవాదాలు!', feedbackLabel: 'మీ అభిప్రాయం చెప్పండి', browseMenu: 'మెనూ చూడండి',
    tdReceived: 'మీ ఆర్డర్ మాకు అందింది.', tdConfirmed: 'వెయిటర్ దాన్ని సరిచూసి కిచెన్‌కు పంపుతారు.', tdPreparing: 'మా చెఫ్‌లు మీ వంటకాలను తాజాగా వండుతారు.', tdReady: 'కిచెన్ మీ వంటకాలను వడ్డించడానికి సిద్ధం చేస్తుంది.', tdServed: 'వెయిటర్ భోజనాన్ని మీ టేబుల్‌కు తీసుకువస్తారు.',
    tyOrder: 'మీ ఆర్డర్', tyDone: 'పూర్తయింది', tyPaid: 'మొత్తం చెల్లించారు', tyDineIn: 'డైన్-ఇన్',
  },
  ta: {
    tb_INACTIVE: 'காலி', tb_OPENED: 'திறக்கப்பட்டது', tb_ACTIVE: 'செயலில்', tb_BILL_REQUESTED: 'பில் கேட்கப்பட்டது', tb_PAID: 'செலுத்தப்பட்டது', os_PENDING: 'நிலுவையில்', os_ACCEPTED: 'உறுதிசெய்யப்பட்டது', os_PREPARING: 'தயாராகிறது', os_PREPARED: 'தயார் ஆனது', os_READY: 'தயார்', os_SERVED: 'பரிமாறப்பட்டது', os_REJECTED: 'நிராகரிக்கப்பட்டது', os_CANCELLED: 'ரத்து',
    welcome: 'வரவேற்கிறோம்', table: 'மேசை {n}', yourWaiter: 'உங்கள் பணியாளர்: {name}',
    tabMenu: 'மெனு', tabOrders: 'என் ஆர்டர்கள்', tabBill: 'பில்',
    search: 'உணவுகளைத் தேடுங்கள், எ.கா. பிரியாணி', clearSearch: 'தேடலை அழி', noMatch: '"{q}" க்கு உணவுகள் இல்லை.',
    mostLoved: 'அதிகம் விரும்பப்படுவது', chefsPick: 'சமையல்காரர் தேர்வு', heroLine: 'எங்கள் சமையலறையிலிருந்து சூடாக',
    addToOrder: 'ஆர்டரில் சேர்', addedN: 'சேர்க்கப்பட்டது · கார்ட்டில் {n}', popular: 'இப்போது பிரபலமானவை',
    add: 'சேர்', soldOut: 'தீர்ந்தது', onlyLeft: '{n} மட்டுமே உள்ளது', customisable: 'விருப்பப்படி', inCart: 'கார்ட்டில் {n}',
    noOrders: 'இன்னும் ஆர்டர் இல்லை. மெனுவிலிருந்து தேர்ந்தெடுங்கள்.', order: 'ஆர்டர் #{n}', cancelOrder: 'இந்த ஆர்டரை ரத்து செய்',
    callWaiter: 'பணியாளரை அழை', orderMore: 'மேலும் ஆர்டர் செய்', requestBill: 'பில் கேள்',
    preparingBill: 'உங்கள் பணியாளர் பில் தயார் செய்கிறார்…', tapRequestBill: 'பணம் செலுத்த தயாரானதும் "பில் கேள்" அழுத்தவும்.',
    items: '{n} உணவு', itemsMany: '{n} உணவுகள்', viewCart: 'கார்ட் பார்', yourOrder: 'உங்கள் ஆர்டர் · மேசை {n}',
    noteKitchen: 'சமையலறைக்குக் குறிப்பு (எ.கா. காரம் குறைவு)', total: 'மொத்தம்',
    waiterConfirms: 'சமையல் தொடங்கும் முன் உங்கள் பணியாளர் மேசையில் இந்த ஆர்டரை உறுதிசெய்வார்.',
    placeOrder: 'ஆர்டர் அனுப்பு', sending: 'அனுப்புகிறோம்…',
    billRequested: 'பில் கேட்கப்பட்டது. {name} விரைவில் கொண்டு வருவார்.', yourWaiterName: 'உங்கள் பணியாளர்',
    paymentReceived: 'பணம் பெறப்பட்டது. நன்றி!',
    orderingClosed: 'பில் கேட்டதால் ஆர்டர் மூடப்பட்டது. மேலும் வேண்டுமானால் பணியாளரிடம் கேளுங்கள்.',
    choose: 'தேர்ந்தெடு', required: 'கட்டாயம்', optional: 'விருப்பம்', pickAny: 'எதையும் தேர்ந்தெடு', addPrice: 'சேர் · {price}', remove: 'நீக்கு',
    offer: 'சலுகை', offersNow: 'இப்போதைய சலுகைகள்',
    payUpi: 'UPI மூலம் {amount} செலுத்து', payUpiHint: 'GPay, PhonePe, Paytm அல்லது எந்த UPI செயலியும் தொகையுடன் திறக்கும்.',
    showQr: 'UPI QR குறியீட்டைக் காட்டு', hideQr: 'QR குறியீட்டை மறை', scanQr: 'எந்த UPI செயலியிலும் ஸ்கேன் செய்யவும்', paidUpi: 'நான் UPI மூலம் செலுத்தினேன்',
    upiWaiting: 'நன்றி! உங்கள் பணியாளர் பணத்தைச் சரிபார்த்து உறுதிசெய்வார்.', orPayWaiter: 'அல்லது பணியாளரிடம் ரொக்கம் அல்லது கார்டு மூலம் செலுத்துங்கள்.',
    sent: 'ஆர்டர் #{n} அனுப்பப்பட்டது! {name} மேசையில் உறுதிசெய்வார்.',
    calledWaiter: 'பணியாளர் அழைக்கப்பட்டார்', billRequestedOk: 'பில் கேட்கப்பட்டது. பணியாளர் வருகிறார்.', cancelled: 'ஆர்டர் ரத்து செய்யப்பட்டது',
    billReady: 'உங்கள் பில் தயார்', cartKept: 'உங்கள் முந்தைய கார்ட் இங்கே உள்ளது. ஆர்டர் அனுப்ப "கார்ட் பார்" அழுத்தவும்.',
    language: 'மொழி',
    tyHope: '{name} இல் உங்கள் உணவு பிடித்திருக்கும் என நம்புகிறோம்.', tyClosed: 'மேசை {n} இப்போது மூடப்பட்டது. மீண்டும் வாருங்கள்!', newOrder: 'புதிய ஆர்டர் தொடங்கு',
    rateTitle: 'உங்கள் அனுபவம் எப்படி இருந்தது?', rateHint: 'நட்சத்திரங்களை அழுத்தவும்', rateComment: 'நாங்கள் எதை மேம்படுத்தலாம்? (விருப்பம்)',
    rateSend: 'மதிப்பீடு அனுப்பு', rateThanks: 'உங்கள் கருத்துக்கு நன்றி!', rateStars: '5 இல் {n} நட்சத்திரங்கள்',
    googleAsk: 'இதை Google இலும் பகிர்வீர்களா? மற்றவர்கள் எங்களைக் கண்டுபிடிக்க இது உதவும்.', googleBtn: 'Google இல் மதிப்பாய்வு எழுதுங்கள்', googleCopied: 'உங்கள் கருத்து நகலெடுக்கப்பட்டது. அதை Google இல் ஒட்டுங்கள்.',
    st_PENDING: 'ஆர்டர் பெறப்பட்டது, பணியாளர் உறுதிசெய்யக் காத்திருக்கிறது', st_ACCEPTED: 'உறுதிசெய்யப்பட்டது, சமையலறைக்கு அனுப்பப்பட்டது',
    st_PREPARING: 'சமையலறையில் உங்கள் உணவு தயாராகிறது', st_PREPARED: 'உணவு தயார் ஆனது',
    st_READY: 'தயார், உங்கள் பணியாளர் கொண்டு வருகிறார்', st_SERVED: 'பரிமாறப்பட்டது. சுவைத்து மகிழுங்கள்!',
    st_REJECTED: 'மன்னிக்கவும், சமையலறையால் இந்த ஆர்டரைச் செய்ய முடியவில்லை', st_CANCELLED: 'ரத்து செய்யப்பட்டது',
    cartLead: 'உங்கள் உணவுகளைச் சரிபார்த்து, சமையலறைக்குக் குறிப்பு சேர்த்து, ஆர்டரை அனுப்புங்கள்.', close: 'மூடு', addNote: 'குறிப்பு சேர்',
    kitchenNote: 'சமையலறைக்கான குறிப்புகள்', subtotal: 'துணைத் தொகை', ordersLead: 'மேசை {n} இன் உங்கள் ஆர்டர்களை இங்கே பாருங்கள்.',
    placedAt: '{time} மணிக்கு கொடுக்கப்பட்டது', stReceived: 'பெறப்பட்டது', stConfirmed: 'உறுதிசெய்யப்பட்டது', orderedItems: 'ஆர்டர் செய்த உணவுகள் ({n})',
    orderTotal: 'ஆர்டர் மொத்தம்', qty: 'அளவு {n}', yourBill: 'உங்கள் பில்', billLead: '{name} இல் உங்கள் உணவின் சுருக்கம்.',
    tyTitle: 'வருகைக்கு நன்றி!', feedbackLabel: 'உங்கள் கருத்தைப் பகிருங்கள்', browseMenu: 'மெனுவைப் பாருங்கள்',
    tdReceived: 'உங்கள் ஆர்டர் எங்களுக்குக் கிடைத்தது.', tdConfirmed: 'வெயிட்டர் சரிபார்த்து சமையலறைக்கு அனுப்புவார்.', tdPreparing: 'எங்கள் சமையல்காரர்கள் உங்கள் உணவைப் புதிதாகச் சமைக்கிறார்கள்.', tdReady: 'சமையலறை உங்கள் உணவைப் பரிமாறத் தயார் செய்கிறது.', tdServed: 'வெயிட்டர் உணவை உங்கள் மேசைக்குக் கொண்டு வருவார்.',
    tyOrder: 'உங்கள் ஆர்டர்', tyDone: 'முடிந்தது', tyPaid: 'மொத்தம் செலுத்தியது', tyDineIn: 'டைன்-இன்',
  },
};

// The usual category names (the demo menu's). Categories the restaurant adds itself stay as typed.
const CATS = {
  hi: { Starters: 'स्टार्टर', Soups: 'सूप', 'Main Course': 'मुख्य व्यंजन', 'Rice & Biryani': 'चावल और बिरयानी', Chinese: 'चाइनीज़', Breads: 'रोटियाँ', Beverages: 'पेय', Desserts: 'मिठाई' },
  te: { Starters: 'స్టార్టర్స్', Soups: 'సూప్స్', 'Main Course': 'ప్రధాన వంటకాలు', 'Rice & Biryani': 'అన్నం & బిర్యానీ', Chinese: 'చైనీస్', Breads: 'రొట్టెలు', Beverages: 'పానీయాలు', Desserts: 'స్వీట్లు' },
  ta: { Starters: 'ஸ்டார்ட்டர்ஸ்', Soups: 'சூப்', 'Main Course': 'முக்கிய உணவு', 'Rice & Biryani': 'சாதம் & பிரியாணி', Chinese: 'சைனீஸ்', Breads: 'ரொட்டிகள்', Beverages: 'பானங்கள்', Desserts: 'இனிப்புகள்' },
};

const KEY = 'rms.lang';
function initialLang() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && T[saved]) return saved;
  } catch { /* storage blocked */ }
  const nav = (navigator.language || 'en').slice(0, 2);
  return T[nav] ? nav : 'en';
}

/** t('key', { n: 2 }) → translated text with {n} filled in. cat('Soups') → translated category name. */
export function useLang() {
  const [lang, setLangState] = useState(initialLang);
  const setLang = useCallback((l) => {
    setLangState(l);
    try { localStorage.setItem(KEY, l); } catch { /* ignore */ }
    document.documentElement.lang = l;
  }, []);
  const t = useCallback((key, vars = {}) => {
    const s = T[lang]?.[key] ?? T.en[key] ?? key;
    return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  }, [lang]);
  const cat = useCallback((name) => CATS[lang]?.[name] || name, [lang]);
  return { lang, setLang, t, cat };
}
