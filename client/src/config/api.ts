import axios from "axios";


const api = axios.create({
    baseURL : import.meta.env.VITE_BASE_URL
})

// INJECT JWT TOKEN FROM LOCALSTORAGE INTO EVERY REQUEST

api.interceptors.request.use((config)=>{
    const token = localStorage.getItem("auth_token")
    if(token){
        config.headers.Authorization = `Bearer ${token}`
    }
    return config
})

//HANDLE AUTH ERRORS GLOBALY

api.interceptors.response.use(
    (Response)=> Response,
    (error) =>{
        if(error.response?.status === 401){
            localStorage.removeItem("auth_token");
            localStorage.removeItem("auth_user");
            //only redirect if not already on auth pages
            if(!window.location.pathname.includes("/login") && 
               !window.location.pathname.includes("/register")){
                window.location.href = "/login"
               }
        }
        return Promise.reject(error)
    }
)

export default api;