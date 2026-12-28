// GetRows absolutePage is one-based.
// Two complete reads detect observed drift; this is not a database snapshot.
// A task can start or end between the reads. When both reads fit in one page,
// each is a single complete query with no paging gap, so the second is used.
// Across pages a difference can hide a skipped row, so it is still refused.
Func<Func<int,int,Tuple<JArray,bool>>,Func<long,JObject>,JArray> scanScheduleTasks=(page,exact)=>{
    int pagesRead=0;
    Func<JArray> scan=()=>{
        var result=new JArray();var seen=new HashSet<long>();int number=1;pagesRead=0;
        while(true){
            var read=page(__SCHEDULE_PAGE_SIZE__,number);var rows=read.Item1;pagesRead++;
            if(rows==null||read.Item2&&rows.Count==0)throw new Ice.BLException("Schedule task inspection did not progress. Nothing may be changed.");
            foreach(var row in rows){
                if(row["SysTaskNum"]?.Type!=JTokenType.Integer||(long)row["SysTaskNum"]<1||!seen.Add((long)row["SysTaskNum"]))
                    throw new Ice.BLException("Schedule task inspection repeated an identity. Nothing may be changed.");
                result.Add(row.DeepClone());
            }
            if(!read.Item2)break;
            number=checked(number+1); // native Int32 absolutePage representation
        }
        return result;
    };
    var first=scan();int firstPages=pagesRead;var second=scan();
    if(!JToken.DeepEquals(first,second)&&(firstPages>1||pagesRead>1))
        throw new Ice.BLException("Schedule tasks changed during inspection. Review again before changing the schedule.");
    foreach(var row in second){
        var current=exact((long)row["SysTaskNum"]);
        if(current==null||!JToken.DeepEquals(row,current))throw new Ice.BLException("Schedule task disappeared or changed during exact readback.");
    }
    return second;
};
