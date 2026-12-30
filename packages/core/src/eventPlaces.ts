/** Places an event frame can name (PRJ-5633): `name: other names`. People from a place count as the place. */
const LIST = `
US: United States, USA, America, American, Americans, U.S.
UK: United Kingdom, Britain, British, U.K.
England: English
Scotland: Scottish, Scots
Wales: Welsh
Northern Ireland: Northern Irish, NI
Ireland: Irish
France: French
Germany: German, Germans
Spain: Spanish
Italy: Italian, Italians
Portugal: Portuguese
Netherlands: Dutch
Belgium: Belgian
Luxembourg:
Switzerland: Swiss
Austria: Austrian
Poland: Polish
Ukraine: Ukrainian, Ukrainians
Russia: Russian, Russians
Belarus: Belarusian
Hungary: Hungarian
Romania: Romanian
Bulgaria: Bulgarian
Greece: Greek
Turkey: Turkish, Türkiye
Cyprus: Cypriot
Serbia: Serbian
Croatia: Croatian
Sweden: Swedish
Norway: Norwegian
Denmark: Danish
Finland: Finnish
Iceland: Icelandic
Greenland:
Israel: Israeli, Israelis
Palestine: Palestinian, Palestinians
Gaza:
West Bank:
Lebanon: Lebanese
Syria: Syrian
Iraq: Iraqi
Iran: Iranian, Iranians
Saudi Arabia: Saudi, Saudis
Yemen: Yemeni
Qatar: Qatari
UAE: Emirates, Dubai, Abu Dhabi
Jordan: Jordanian
Egypt: Egyptian
Libya: Libyan
Sudan: Sudanese
South Sudan:
Ethiopia: Ethiopian
Somalia: Somali
Kenya: Kenyan
Uganda: Ugandan
Rwanda: Rwandan
Tanzania: Tanzanian
Nigeria: Nigerian, Nigerians
Niger:
Ghana: Ghanaian
Chad: Chadian
Mali: Malian
Senegal: Senegalese
Congo: Congolese, DRC
Zimbabwe: Zimbabwean
South Africa: South African, South Africans
Morocco: Moroccan
Algeria: Algerian
Tunisia: Tunisian
China: Chinese
Hong Kong:
Taiwan: Taiwanese
Japan: Japanese
South Korea: South Korean
North Korea: North Korean
India: Indian, Indians
Pakistan: Pakistani
Bangladesh: Bangladeshi
Sri Lanka: Sri Lankan
Nepal: Nepali, Nepalese
Afghanistan: Afghan, Afghans
Myanmar: Burmese
Thailand: Thai
Vietnam: Vietnamese
Cambodia: Cambodian
Malaysia: Malaysian
Singapore: Singaporean
Indonesia: Indonesian
Philippines: Filipino, Filipinos
Maldives: Maldivian
Australia: Australian, Australians
New Zealand: New Zealander
Fiji: Fijian
Canada: Canadian, Canadians
Mexico: Mexican
Cuba: Cuban, Cubans
Haiti: Haitian
Jamaica: Jamaican
Venezuela: Venezuelan
Colombia: Colombian
Brazil: Brazilian
Argentina: Argentinian, Argentine
Chile: Chilean
Peru: Peruvian
Ecuador: Ecuadorian
Panama: Panamanian
Europe: European, EU
Africa: African
London: Londoner, Londoners
Paris:
Berlin:
Rome:
Madrid:
Moscow:
Kyiv: Kiev
Havana:
Beirut:
Tehran:
Jerusalem:
Tel Aviv:
Beijing:
Tokyo:
Seoul:
Washington:
New York:
Los Angeles:
San Francisco:
San Antonio:
Chicago:
Miami:
Manchester:
Birmingham:
Liverpool:
Leeds:
Sheffield:
Bristol:
Newcastle:
Nottingham:
Edinburgh:
Glasgow:
Aberdeen:
Dundee:
Cardiff:
Swansea:
Belfast:
Dublin:
Sydney:
Melbourne:
Brisbane:
Perth:
Adelaide:
Hobart:
Canberra:
Auckland:
Wellington:
Christchurch:
Queensland:
Victoria:
Tasmania:
New South Wales: NSW
Delhi: New Delhi
Mumbai:
Kolkata:
Chennai:
Bengaluru: Bangalore
Hyderabad:
Kerala: Keralam
Tamil Nadu:
Karnataka:
Telangana:
Andhra Pradesh: A.P.
Punjab:
Haryana:
Rajasthan:
Gujarat:
Maharashtra:
Bihar:
Jharkhand:
Assam:
Goa:
Kashmir:
Uttar Pradesh: U.P.
West Bengal: W.B., Bengal
California:
Texas:
Florida:
Arizona:
New Jersey:
Hawaii:
Wyoming:
Alaska:
Utah:`;

/** Every name in lowercase, and the place it means. */
export const EVENT_PLACES: ReadonlyMap<string, string> = new Map(
  LIST.trim().split("\n").flatMap((line) => {
    const at = line.indexOf(":");
    const place = line.slice(0, at);
    return [place, ...line.slice(at + 1).split(",")].map((n) => [n.trim().toLowerCase(), place] as const).filter(([n]) => n);
  }),
);
