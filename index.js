
require('dotenv').config(); // ✅ Load environment variables

const express = require('express');
const axios = require('axios');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

const GOOGLE_API_KEY = process.env.GOOGLE_API_KEY || "YOUR_API_KEY_HERE";
const PROXIES = process.env.PROXIES ? process.env.PROXIES.split(',') : [];
let proxyIndex = 0;

const getNextProxy = () => {
  if (PROXIES.length === 0) return null;
  const proxy = PROXIES[proxyIndex];
  proxyIndex = (proxyIndex + 1) % PROXIES.length;
  return proxy;
};

const getPlaceDetails = async (placeId) => {
  const detailsUrl = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${placeId}&fields=formatted_address,plus_code,opening_hours,international_phone_number,website,price_level,url,editorial_summary&key=${GOOGLE_API_KEY}`;
  try {
    const proxy = getNextProxy();
    const { data } = await axios.get(detailsUrl, { proxy });
    return data.result;
  } catch (error) {
    console.error(`Failed to get details for place_id: ${placeId}`, error.message);
    return null;
  }
};

app.post('/scrape', async (req, res) => {
  const { city, keyword, areas } = req.body;
  const searchQueries = areas && areas.length > 0 ? areas.map(area => `${keyword} ${area} ${city}`) : [`${keyword} ${city}`];

  const allResults = new Map();

  try {
    for (const query of searchQueries) {
      console.log(`🔍 Searching for "${query}"...`);

      const geoResp = await axios.get(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&key=${GOOGLE_API_KEY}`, { proxy: getNextProxy() });
      const location = geoResp.data.results[0]?.geometry.location;

      if (!location) {
        console.warn(`📍 Location not found for "${query}"`);
        continue;
      }

      console.log(`📍 Coordinates for ${query}: lat=${location.lat}, lng=${location.lng}`);

      let pagetoken = null;
      do {
        const url = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${location.lat},${location.lng}&radius=50000&keyword=${encodeURIComponent(keyword)}&key=${GOOGLE_API_KEY}${pagetoken ? `&pagetoken=${pagetoken}` : ''}`;

        const { data } = await axios.get(url, { proxy: getNextProxy() });

        if (data.results) {
          for (const place of data.results) {
            if (!allResults.has(place.place_id)) {
              allResults.set(place.place_id, place);
            }
          }
        }

        pagetoken = data.next_page_token;
        if (pagetoken) await new Promise(resolve => setTimeout(resolve, 2000));
      } while (pagetoken && allResults.size < 120);

      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    const enrichedResults = [];
    for (const place of Array.from(allResults.values())) {
      const details = await getPlaceDetails(place.place_id);
      enrichedResults.push({ ...place, ...details });
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    const formatted = enrichedResults.map(place => ({
      business_name: place.name,
      category: place.types?.[0],
      rating: place.rating,
      review_count: place.user_ratings_total,
      address: place.formatted_address || place.vicinity,
      plus_code: place.plus_code?.global_code,
      google_maps_url: place.url,
      opening_hours: place.opening_hours?.weekday_text,
      phone_number: place.international_phone_number,
      website_url: place.website,
      business_status: place.business_status,
      photo_urls: place.photos?.map(p => `https://maps.googleapis.com/maps/api/place/photo?maxwidth=400&photoreference=${p.photo_reference}&key=${GOOGLE_API_KEY}`) || [],
      latitude: place.geometry?.location?.lat,
      longitude: place.geometry?.location?.lng,
      description: place.editorial_summary?.overview,
      price_level: place.price_level,
      place_id: place.place_id,
    }));

    res.json(formatted);
  } catch (error) {
    console.error('❌ Scrape failed:', error.message);
    res.status(500).json({ error: 'Scrape failed' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ Server running on http://localhost:${PORT}`);
});
