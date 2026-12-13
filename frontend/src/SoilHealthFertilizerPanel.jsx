import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Info,
  Leaf,
  FlaskConical,
  Sprout,
} from "lucide-react";

function Icon({ icon: IconComponent, size = 18 }) {
  return <IconComponent className="app-icon" size={size} aria-hidden="true" focusable="false" />;
}

export default function SoilHealthFertilizerPanel({
  result,
  onSaveArea,
  loadSoilHealth,
  formatError,
}) {
  const [analysis, setAnalysis] = useState(null);
  const [analysisLoading, setAnalysisLoading] = useState(true);
  const [analysisError, setAnalysisError] = useState("");
  const [landArea, setLandArea] = useState(result.land_area == null ? "" : String(result.land_area));
  const [landAreaUnit, setLandAreaUnit] = useState(result.land_area_unit || "acre");
  const [areaSaving, setAreaSaving] = useState(false);
  const [areaMessage, setAreaMessage] = useState("");
  const [areaError, setAreaError] = useState("");

  useEffect(() => {
    let active = true;
    setAnalysis(null);
    setAnalysisError("");
    setAnalysisLoading(true);
    loadSoilHealth(result.id)
      .then((data) => {
        if (active) setAnalysis(data);
      })
      .catch((requestError) => {
        if (active) setAnalysisError(formatError(requestError));
      })
      .finally(() => {
        if (active) setAnalysisLoading(false);
      });

    return () => {
      active = false;
    };
  }, [formatError, loadSoilHealth, result.id]);

  useEffect(() => {
    setLandArea(result.land_area == null ? "" : String(result.land_area));
    setLandAreaUnit(result.land_area_unit || "acre");
  }, [result.id, result.land_area, result.land_area_unit]);

  async function saveArea(event) {
    event.preventDefault();
    const parsedArea = Number(landArea);
    if (!Number.isFinite(parsedArea) || parsedArea <= 0 || parsedArea > 100000) {
      setAreaError("Enter a land area greater than 0 and no more than 100,000.");
      return;
    }

    setAreaSaving(true);
    setAreaError("");
    setAreaMessage("");
    try {
      await onSaveArea(result.id, parsedArea, landAreaUnit);
      setAreaMessage("Land area saved with this prediction record.");
    } catch (requestError) {
      setAreaError(requestError instanceof Error ? requestError.message : "Could not save the land area.");
    } finally {
      setAreaSaving(false);
    }
  }

  return (
    <section className="soil-health-panel glow-frame" aria-labelledby="soil-health-title">
      <header className="soil-health-header">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" />FIELD CONDITION</div>
          <h2 className="glow-heading" id="soil-health-title">Soil Health &amp; Fertilizer Recommendations</h2>
        </div>
        <span className="soil-status-badge"><Icon icon={Info} size={15} />Evidence-limited</span>
      </header>
      {analysisLoading && <p className="soil-health-loading" role="status">Preparing the soil assessment…</p>}
      {!analysisLoading && analysisError && <p className="soil-health-error" role="alert">{analysisError}</p>}
      {!analysisLoading && !analysisError && analysis && <>
        <div className="soil-health-summary glow-frame">
          <Icon icon={Info} size={19} />
          <div><b>{analysis.overall_label}</b><p>{analysis.overall_note}</p></div>
        </div>

        <div className="soil-nutrient-grid">
          {analysis.nutrients.map((nutrient) => <article className="soil-nutrient-card glow-frame" key={nutrient.key}>
            <div className="soil-nutrient-heading">
              <span><Icon icon={nutrient.key === "N" ? Leaf : Sprout} size={17} />{nutrient.label} ({nutrient.key})</span>
              <b>{nutrient.value}</b>
            </div>
            <div className="soil-nutrient-track" role="progressbar" aria-label={`${nutrient.label} model-input scale`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={nutrient.scale_percent}>
              <i style={{ width: `${nutrient.scale_percent}%` }} />
            </div>
            <div className="soil-nutrient-foot"><span>{nutrient.status_label}</span><small>{nutrient.scale_min}–{nutrient.scale_max} model range · unit not recorded</small></div>
          </article>)}
          <article className={`soil-nutrient-card glow-frame soil-ph-card soil-ph-${analysis.ph.status}`}>
            <div className="soil-nutrient-heading">
              <span><Icon icon={FlaskConical} size={17} />Soil pH</span>
              <b>{analysis.ph.value}</b>
            </div>
            <div className="soil-ph-status">{analysis.ph.status_label}</div>
            <p>{analysis.ph.note}</p>
          </article>
        </div>

        <div className="soil-health-limitations">
          <b>What is still needed for a reliable fertilizer plan</b>
          <ul>{analysis.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}</ul>
        </div>

        <div className="fertilizer-guideline glow-frame">
          <div>
            <span className="panel-eyebrow">CROP + LOCATION GUIDELINE</span>
            <h3>No verified dose for {analysis.recommended_crop}{analysis.state ? ` in ${analysis.state}` : " in an unrecorded state"}</h3>
            <p>{analysis.fertilizer_guideline_note}</p>
          </div>
          <form className="fertilizer-area-form" onSubmit={saveArea}>
            <label htmlFor={`land-area-${result.id}`}>Land area for this prediction</label>
            <div className="fertilizer-area-controls">
              <input
                id={`land-area-${result.id}`}
                type="number"
                min="0.01"
                max="100000"
                step="any"
                value={landArea}
                onChange={(event) => {
                  setLandArea(event.target.value);
                  setAreaMessage("");
                  setAreaError("");
                }}
                placeholder="Enter area"
                required
              />
              <select aria-label="Land area unit" value={landAreaUnit} onChange={(event) => {
                setLandAreaUnit(event.target.value);
                setAreaMessage("");
              }}>
                <option value="acre">acre</option>
                <option value="hectare">hectare</option>
              </select>
              <button className="button button-dark" type="submit" disabled={areaSaving}>
                {areaSaving ? "Saving…" : "Save area"}
              </button>
            </div>
            {result.land_area != null && <small className="fertilizer-area-saved">Saved: {result.land_area} {result.land_area_unit}</small>}
            {areaMessage && <p className="fertilizer-area-message" role="status">{areaMessage}</p>}
            {areaError && <p className="fertilizer-area-error" role="alert">{areaError}</p>}
            <p className="fertilizer-area-note">Area is saved to this record. A total fertilizer quantity is withheld until a verified crop/state rate is available.</p>
          </form>
        </div>

        <div className="fertilizer-reference-heading">
          <div><span className="panel-eyebrow">VERIFIED MANUFACTURER REFERENCES</span><h3>Product information only — not a prescription</h3></div>
          <p>These products are not recommended for this field without a supported soil diagnosis and local rate.</p>
        </div>
        <div className="fertilizer-reference-grid">
          {analysis.product_references.map((product) => <article className="fertilizer-reference-card glow-frame" key={product.product_name}>
            <div className="fertilizer-product-title"><span>{product.brand}</span><h4>{product.product_name}</h4></div>
            <dl>
              <div><dt>Nutrient composition</dt><dd>{product.nutrient_composition}</dd></div>
              <div><dt>Why no dose is given</dt><dd>{product.why_not_prescribed}</dd></div>
              <div><dt>Package size</dt><dd>{product.package_size || "Not stated by source"}</dd></div>
              <div><dt>Approximate price</dt><dd>{product.approximate_price_inr == null ? "Not verified" : `₹${product.approximate_price_inr}`}</dd></div>
              <div><dt>Recommended quantity</dt><dd>Not prescribed for this crop and soil record</dd></div>
              <div><dt>Application frequency</dt><dd>Not prescribed without a verified crop/state plan</dd></div>
            </dl>
            <p>{product.application_note}</p>
            <a href={product.source_url} target="_blank" rel="noopener noreferrer">Manufacturer product details <Icon icon={ArrowUpRight} size={14} /></a>
          </article>)}
        </div>
        <p className="fertilizer-disclaimer">No micronutrient deficiency is inferred. Confirm soil-test units and obtain a crop- and state-specific recommendation from a soil-testing laboratory or local agricultural extension service before applying fertilizer.</p>
      </>}
    </section>
  );
}
