// Native DirectiveCompileError is an error result, except when its text explicitly
// contains only standard compiler warning records. Never infer success from an
// unrecognized native error. Ordinary BpValidation uses its native severity enum.
bool IsWarningOnlyCompilerDiagnostic(string text)
{
    if(string.IsNullOrWhiteSpace(text))return false;
    var lines=text.Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries);
    return lines.Length>0&&lines.All(line=>System.Text.RegularExpressions.Regex.IsMatch(line,
        @"^\s*(?:.*?\([0-9]+(?:,[0-9]+)*\)\s*:\s*)?warning\s+[A-Za-z]+[0-9]+\s*:",
        System.Text.RegularExpressions.RegexOptions.IgnoreCase));
}
