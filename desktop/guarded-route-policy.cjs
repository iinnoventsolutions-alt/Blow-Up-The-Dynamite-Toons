function guardedRouteRequested({isPackaged,platform,testExportOptIn,env}){
 return isPackaged===false && platform==='darwin' && testExportOptIn===true && env.V1124_ENABLE_MP4_MOV==='1' && env.V1124_ENABLE_GUARDED_EXPORT==='1';
}
function guardedRouteCapabilities({requested,ready,exportOptIn,capabilities}){
 return {webm:true,mp4:!!(exportOptIn&&capabilities.mp4&&(!requested||ready)),mov:!!(exportOptIn&&capabilities.mov&&(!requested||ready))};
}
module.exports={guardedRouteRequested,guardedRouteCapabilities};
