// Loading screen branding. The same rules as src/loading-brand.mjs checkBrand:
// - fields: mark, motion, palette {light, dark} of background/text/muted/accent/track (#rgb or #rrggbb), tagline;
//   the site brand may also set markOnEveryApp;
// - an app's mark is a package path to an .svg file, read from the verified package at install; the site's mark is
//   SVG text uploaded in Applications;
// - a mark must parse as XML with one svg root element; DTDs, CDATA and processing instructions are refused, and the
//   reader resolves nothing external. The browser shows the mark as an image, so no script in it ever runs.
// The stored brand has the mark as SVG text, so a launch's resolve can hand it to the loading screen directly.
// The browser's reader (src/loading-brand.mjs parseSvg) accepts the same marks: names are ASCII letters, digits,
// _ . - with at most one prefix, the root is exactly <svg>, and a leading byte order mark is dropped.
var brandXmlName = new System.Text.RegularExpressions.Regex("^[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?\\z");
Func<string,string> brandWithoutByteOrderMark = brandText => brandText != null
    && brandText.StartsWith("﻿", StringComparison.Ordinal)
    ? brandText.Substring(1)
    : brandText;
Func<string,string> brandSvgProblem = svgText => {
    if (string.IsNullOrWhiteSpace(svgText)) return "the mark is empty";
    try {
        var brandXmlSettings = new System.Xml.XmlReaderSettings {
            DtdProcessing = System.Xml.DtdProcessing.Prohibit,
            XmlResolver = null,
            ConformanceLevel = System.Xml.ConformanceLevel.Document
        };
        string brandRoot = null;
        using (var brandReader = System.Xml.XmlReader.Create(new System.IO.StringReader(svgText), brandXmlSettings)) {
            while (brandReader.Read()) {
                if (brandReader.NodeType == System.Xml.XmlNodeType.ProcessingInstruction) return "a processing instruction";
                if (brandReader.NodeType == System.Xml.XmlNodeType.CDATA) return "a CDATA section";
                if (brandReader.NodeType != System.Xml.XmlNodeType.Element) continue;
                if (brandRoot == null) brandRoot = brandReader.Name;
                if (!brandXmlName.IsMatch(brandReader.Name)) return "the name " + brandReader.Name + " (use ASCII letters, digits, _ . -)";
                if (brandReader.MoveToFirstAttribute()) {
                    do {
                        if (!brandXmlName.IsMatch(brandReader.Name))
                            return "the attribute name " + brandReader.Name + " (use ASCII letters, digits, _ . -)";
                    } while (brandReader.MoveToNextAttribute());
                    brandReader.MoveToElement();
                }
            }
        }
        return brandRoot == "svg" ? null : "the mark must be one <svg> element";
    } catch (System.Xml.XmlException brandXmlError) { return brandXmlError.Message; }
};
// Checks a brand; readMark(path) returns the package file's bytes (app brands) or is null (site brands: mark is text;
// or the early install check, which validates the path's form only). Returns the stored form, or throws one message.
Func<JToken,bool,Func<string,byte[]>,bool,JObject> checkLoadingBrand = (brandInput, brandIsSite, readBrandMark, readBrandMarkNow) => {
    var brandObject = brandInput as JObject;
    if (brandObject == null) throw new Ice.BLException("The loading screen brand must be an object.");
    var brandProblems = new List<string>();
    var brandKeys = brandIsSite ? new[] { "mark", "motion", "palette", "tagline", "markOnEveryApp" } : new[] { "mark", "motion", "palette", "tagline" };
    foreach (var brandProperty in brandObject.Properties())
        if (!brandKeys.Contains(brandProperty.Name)) brandProblems.Add("unknown field \"" + brandProperty.Name + "\"");
    var brandStored = new JObject();
    var brandMark = brandObject["mark"];
    if (brandMark != null) {
        string brandMarkText = brandMark.Type == JTokenType.String ? (string)brandMark : null;
        if (string.IsNullOrWhiteSpace(brandMarkText)) brandProblems.Add("mark must be SVG text or a package path to an .svg file");
        else if (!brandIsSite) {
            if (!System.Text.RegularExpressions.Regex.IsMatch(brandMarkText, "^[A-Za-z0-9_./-]+\\.[sS][vV][gG]\\z")
                || brandMarkText.Split('/').Any(brandPart => brandPart == ".." || brandPart == ""))
                brandProblems.Add("mark \"" + brandMarkText + "\" must be a relative path to an .svg file in the package");
            else if (readBrandMarkNow) {
                byte[] brandMarkBytes = null;
                try {
                    brandMarkBytes = readBrandMark(brandMarkText);
                } catch (Exception) {
                    brandProblems.Add("mark \"" + brandMarkText + "\" is not in the package");
                }
                if (brandMarkBytes != null) {
                    string brandMarkSvg = null;
                    try {
                        brandMarkSvg = new System.Text.UTF8Encoding(false, true).GetString(brandMarkBytes);
                        brandMarkSvg = brandWithoutByteOrderMark(brandMarkSvg);
                    } catch (Exception) {
                        brandProblems.Add("mark \"" + brandMarkText + "\" is not UTF-8 text");
                    }
                    if (brandMarkSvg != null) {
                        var brandSvgIssue = brandSvgProblem(brandMarkSvg);
                        if (brandSvgIssue != null) brandProblems.Add("the mark is not a valid SVG: " + brandSvgIssue);
                        else brandStored["mark"] = brandMarkSvg;
                    }
                }
            }
        } else {
            brandMarkText = brandWithoutByteOrderMark(brandMarkText);
            var brandSvgIssue = brandSvgProblem(brandMarkText);
            if (brandSvgIssue != null) brandProblems.Add("the mark is not a valid SVG: " + brandSvgIssue);
            else brandStored["mark"] = brandMarkText;
        }
    }
    var brandMotion = brandObject["motion"];
    if (brandMotion != null) {
        if (brandMotion.Type == JTokenType.String
            && new[] { "breathe", "spin", "sweep", "draw", "weave", "fill", "still", "own" }.Contains((string)brandMotion))
            brandStored["motion"] = (string)brandMotion;
        else brandProblems.Add("motion must be one of breathe, spin, sweep, draw, weave, fill, still, own");
    }
    var brandPalette = brandObject["palette"];
    if (brandPalette != null) {
        if (!(brandPalette is JObject)) brandProblems.Add("palette must be an object with light and dark colors");
        else {
            var brandPaletteStored = new JObject();
            foreach (var brandTheme in ((JObject)brandPalette).Properties()) {
                if (brandTheme.Name != "light" && brandTheme.Name != "dark") {
                    brandProblems.Add("unknown palette theme \"" + brandTheme.Name + "\"");
                    continue;
                }
                if (!(brandTheme.Value is JObject)) { brandProblems.Add("palette." + brandTheme.Name + " must be an object"); continue; }
                var brandColours = new JObject();
                foreach (var brandColour in ((JObject)brandTheme.Value).Properties()) {
                    if (!new[] { "background", "text", "muted", "accent", "track" }.Contains(brandColour.Name))
                        brandProblems.Add("unknown color palette." + brandTheme.Name + "." + brandColour.Name);
                    else if (brandColour.Value.Type != JTokenType.String
                        || !System.Text.RegularExpressions.Regex.IsMatch(
                            (string)brandColour.Value, "^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})\\z"
                        ))
                        brandProblems.Add("palette." + brandTheme.Name + "." + brandColour.Name + " must be #rgb or #rrggbb");
                    else brandColours[brandColour.Name] = ((string)brandColour.Value).ToLowerInvariant();
                }
                if (brandColours.Count > 0) brandPaletteStored[brandTheme.Name] = brandColours;
            }
            if (brandPaletteStored.Count > 0) brandStored["palette"] = brandPaletteStored;
        }
    }
    var brandTagline = brandObject["tagline"];
    if (brandTagline != null) {
        if (brandTagline.Type == JTokenType.String
            && !string.IsNullOrWhiteSpace((string)brandTagline)
            && !((string)brandTagline).Any(brandChar => brandChar < ' '))
            brandStored["tagline"] = ((string)brandTagline).Trim();
        else brandProblems.Add("tagline must be one line of text");
    }
    if (brandIsSite && brandObject["markOnEveryApp"] != null) {
        if (brandObject["markOnEveryApp"].Type == JTokenType.Boolean)
            brandStored["markOnEveryApp"] = (bool)brandObject["markOnEveryApp"];
        else brandProblems.Add("markOnEveryApp must be true or false");
    }
    if (brandProblems.Count > 0) throw new Ice.BLException("Invalid loading screen brand: " + string.Join("; ", brandProblems) + ".");
    return brandStored;
};
